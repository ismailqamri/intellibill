const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Settings = require("../models/WhatsAppSettings");
const Contact = require("../models/WhatsAppContact");
const Reminder = require("../models/WhatsAppReminder");
const { getWhatsAppConfig, publicConnection } = require("../config/whatsapp");
const { DEFAULT_SETTINGS, attempt } = require("../services/whatsappReminderService");
const { eligibility, normalizeIndianNumber, signatureValid } = require("../utils/whatsapp");
const { checkConnection, WhatsAppError } = require("../services/whatsappService");
const webhookService = require("../services/whatsappWebhookService");
const { initializeWhatsApp } = require("../middleware/whatsappMiddleware");
const safe = (handler) => async (req, res) => {
    try {
        await handler(req, res);
    }
    catch (error) {
        if (error.code === "NOT_FOUND")
            return res.status(404).json({ success: false, message: "Invoice not found in your account." });
        res.status(503).json({ success: false, message: "Reminder operation could not complete. Check history before retrying." });
    }
};
const validId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
function pageNumber(value) { const n = Number(value || 1); return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : null; }
exports.status = safe(async (req, res) => {
    const config = getWhatsAppConfig();
    const settings = await Settings.findOne({ user: req.user.id }).lean();
    res.json({ success: true, ...publicConnection(config), lastConnectionCheck: settings?.connectionCheck || null, assignedToAccount: config.mode === "dry-run" || config.ownerId === String(req.user.id) });
});
exports.checkConnection = safe(async (req, res) => {
    const config = getWhatsAppConfig();
    if (config.mode === "dry-run" || config.mode === "disabled")
        return res.status(422).json({ success: false, message: "Dry run never contacts Meta. Configure test mode to request a read-only check." });
    if (String(req.user.id) !== config.ownerId)
        return res.status(403).json({ success: false, message: "This login is not assigned to the configured Meta business account." });
    let check;
    try {
        const result = await checkConnection({ config });
        check = { status: result.connectionStatus, checkedAt: new Date(), message: result.note };
    }
    catch (error) {
        check = { status: "blocked", checkedAt: new Date(), code: error instanceof WhatsAppError ? error.code : "CHECK_FAILED", message: error instanceof WhatsAppError ? error.message : "Connection check failed. No message was sent." };
    }
    await Settings.findOneAndUpdate({ user: req.user.id }, { $set: { connectionCheck: check } }, { upsert: true, returnDocument: "after" });
    res.json({ success: true, check, message: check.message });
});
exports.getSettings = safe(async (req, res) => {
    const settings = await Settings.findOne({ user: req.user.id }).lean();
    res.json({ success: true, settings: settings || DEFAULT_SETTINGS });
});
exports.saveSettings = safe(async (req, res) => {
    const b = req.body || {};
    const times = [b.reminderTime, b.businessStart, b.businessEnd];
    if (typeof b.businessName !== "string" || !b.businessName.trim() || b.businessName.trim().length > 120
        || typeof b.weeklyEnabled !== "boolean" || !Number.isInteger(b.weekday) || b.weekday < 0 || b.weekday > 6
        || times.some((t) => typeof t !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))
        || b.businessStart >= b.businessEnd || b.reminderTime < b.businessStart || b.reminderTime >= b.businessEnd
        || (b.timezone && b.timezone !== "Asia/Kolkata")) {
        return res.status(400).json({ success: false, message: "Provide a business name, weekday 0–6, and valid same-day business hours containing the reminder time (Asia/Kolkata)." });
    }
    const settings = await Settings.findOneAndUpdate({ user: req.user.id }, { $set: { businessName: b.businessName.trim(), weeklyEnabled: b.weeklyEnabled, weekday: b.weekday, reminderTime: b.reminderTime, businessStart: b.businessStart, businessEnd: b.businessEnd, timezone: "Asia/Kolkata" } }, { upsert: true, returnDocument: "after", runValidators: true });
    res.json({ success: true, settings });
});
exports.invoices = safe(async (req, res) => {
    const page = pageNumber(req.query.page);
    if (!page)
        return res.status(400).json({ success: false, message: "Invalid page." });
    const filter = { user: req.user.id, balanceAmount: { $gt: 0 }, paymentStatus: { $ne: "PAID" } };
    const invoices = await Invoice.find(filter).select("invoiceNumber customer customerName balanceAmount dueDate status cancelledAt paymentStatus").populate("customer", "name whatsappNumber").sort({ _id: -1 }).skip((page - 1) * 50).limit(50).lean();
    const contacts = await Contact.find({ user: req.user.id, customer: { $in: invoices.map((i) => i.customer?._id).filter(Boolean) } }).lean();
    const map = new Map(contacts.map((c) => [String(c.customer), c]));
    res.json({ success: true, page, total: await Invoice.countDocuments(filter), invoices: invoices.map((invoice) => {
            const contact = map.get(String(invoice.customer?._id));
            return { ...invoice, consent: contact ? { optedIn: contact.optedIn, consentSource: contact.consentSource, consentAt: contact.consentAt, optedOutAt: contact.optedOutAt, numberMatches: contact.recipient === normalizeIndianNumber(invoice.customer?.whatsappNumber) } : null, ineligibleReason: eligibility(invoice, contact) };
        }), legacyNotice: "Invoices without a recorded owner are excluded. Existing records are never automatically assigned." });
});
exports.consent = safe(async (req, res) => {
    if (!validId(req.params.customerId))
        return res.status(400).json({ success: false, message: "Invalid customer ID." });
    const invoice = await Invoice.findOne({ user: req.user.id, customer: req.params.customerId }).populate("customer", "whatsappNumber");
    if (!invoice?.customer)
        return res.status(404).json({ success: false, message: "Customer not found in your invoices." });
    const b = req.body || {};
    if (typeof b.optedIn !== "boolean" || (b.optedIn && (typeof b.consentSource !== "string" || !b.consentSource.trim() || b.consentSource.length > 300)))
        return res.status(400).json({ success: false, message: "Record explicit consent and its source before enabling reminders." });
    const existing = await Contact.findOne({ user: req.user.id, customer: req.params.customerId });
    const recipient = normalizeIndianNumber(invoice.customer.whatsappNumber) || existing?.recipient;
    if (!recipient)
        return res.status(400).json({ success: false, message: "Set a valid customer WhatsApp number in Customers first." });
    const update = { recipient, optedIn: b.optedIn, consentSource: b.optedIn ? b.consentSource.trim() : "Owner recorded opt-out", ...(b.optedIn ? { consentAt: new Date() } : { optedOutAt: new Date() }) };
    const contact = await Contact.findOneAndUpdate({ user: req.user.id, customer: req.params.customerId }, { $set: update, ...(b.optedIn ? { $unset: { optedOutAt: 1 } } : {}) }, { upsert: true, returnDocument: "after", runValidators: true });
    res.json({ success: true, contact });
});
exports.sendReminder = safe(async (req, res) => {
    if (!validId(req.params.invoiceId))
        return res.status(400).json({ success: false, message: "Invalid invoice ID." });
    const result = await attempt(req.user.id, req.params.invoiceId, "manual");
    res.status(result.ok ? 200 : result.code === "DUPLICATE_REMINDER" ? 409 : 422).json({ success: result.ok, ...result, message: result.ok ? result.simulated ? "Dry run recorded. Nothing was sent to Meta." : "Meta accepted the request. Delivery is awaiting a webhook." : result.reminder?.error?.message || result.code });
});
exports.history = safe(async (req, res) => {
    const page = pageNumber(req.query.page);
    if (!page)
        return res.status(400).json({ success: false, message: "Invalid page." });
    const filter = { user: req.user.id };
    if (req.query.invoiceId) {
        if (!validId(req.query.invoiceId))
            return res.status(400).json({ success: false, message: "Invalid invoice ID." });
        filter.invoice = req.query.invoiceId;
    }
    res.json({ success: true, page, total: await Reminder.countDocuments(filter), reminders: await Reminder.find(filter).select("-dedupeKey -phoneNumberId -businessAccountId").sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean() });
});
exports.verifyWebhook = (req, res) => {
    const config = getWhatsAppConfig();
    if (!config.verifyToken || req.query["hub.mode"] !== "subscribe" || req.query["hub.verify_token"] !== config.verifyToken || typeof req.query["hub.challenge"] !== "string" || req.query["hub.challenge"].length > 1000)
        return res.sendStatus(403);
    res.status(200).type("text/plain").send(req.query["hub.challenge"]);
};
exports.receiveWebhook = async (req, res) => {
    const config = getWhatsAppConfig();
    if (!signatureValid(req.body, req.get("x-hub-signature-256"), config.appSecret))
        return res.sendStatus(401);
    let payload;
    try {
        payload = JSON.parse(req.body.toString("utf8"));
    }
    catch {
        return res.sendStatus(400);
    }
    try {
        await initializeWhatsApp();
        await webhookService.handle(payload, config);
        res.sendStatus(200);
    }
    catch {
        res.sendStatus(503);
    } // Meta may retry; only acknowledge after durable processing.
};
