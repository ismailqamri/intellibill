const Invoice = require("../models/Invoice"), Company = require("../models/CompanySettings");
const Consent = require("../models/WhatsAppInvoiceConsent"), Delivery = require("../models/WhatsAppInvoiceDelivery");
const service = require("../services/whatsappInvoiceDeliveryService");
const invoiceWebhook = require("../services/whatsappInvoiceDeliveryWebhook");
const reminderWebhook = require("../services/whatsappWebhookService");
const { getWhatsAppConfig } = require("../config/whatsapp");
const { getInvoiceDeliveryConfig } = require("../config/whatsappInvoiceDelivery");
const { normalizeIndianNumber, signatureValid } = require("../utils/whatsapp");
const { initializeInvoiceDelivery } = require("../middleware/whatsappInvoiceDeliveryMiddleware");
const { initializeWhatsApp } = require("../middleware/whatsappMiddleware");
const validId = value => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const safe = handler => async (req, res) => {
    try {
        if (!validId(req.params.invoiceId))
            return res.status(400).json({ success: false, message: "Invalid invoice ID." });
        await handler(req, res);
    }
    catch (error) {
        res.status(error.code === "NOT_FOUND" ? 404 : 503).json({ success: false, message: error.code === "NOT_FOUND" ? "Invoice not found in your account." : "Invoice delivery could not complete. Check history before retrying." });
    }
};
exports.details = safe(async (req, res) => {
    const { invoice, consent } = await service.snapshot(req.user.id, req.params.invoiceId);
    const config = getInvoiceDeliveryConfig();
    res.json({ success: true, invoice, settings: await Company.findOne().lean(), consent: consent ? { optedIn: consent.optedIn, optedOutAt: consent.optedOutAt, consentSource: consent.consentSource, numberMatches: consent.recipient === normalizeIndianNumber(invoice.customer?.whatsappNumber) } : null,
        mode: config.mode, sendingEnabled: config.sendingEnabled, assignedToAccount: config.mode === "dry-run" || config.ownerId === String(req.user.id), ineligibleReason: service.invoiceEligibility(invoice, consent),
        deliveries: await Delivery.find({ user: req.user.id, invoice: req.params.invoiceId }).select("-dedupeKey -phoneNumberId -businessAccountId").sort({ createdAt: -1 }).limit(20).lean() });
});
exports.send = safe(async (req, res) => {
    const result = await service.enqueue(req.user.id, req.params.invoiceId, "manual");
    res.status(result.queued ? 202 : result.code === "DUPLICATE_DELIVERY" ? 409 : 422).json({ success: result.queued, code: result.code, delivery: result.delivery, message: result.queued ? "Invoice PDF delivery queued. Dry runs do not contact Meta." : result.code });
});
exports.consent = safe(async (req, res) => {
    const { invoice } = await service.snapshot(req.user.id, req.params.invoiceId);
    if (!invoice.customer?._id)
        return res.status(422).json({ success: false, message: "A linked customer is required." });
    const body = req.body || {};
    if (typeof body.optedIn !== "boolean" || (body.optedIn && (typeof body.consentSource !== "string" || !body.consentSource.trim() || body.consentSource.length > 300)))
        return res.status(400).json({ success: false, message: "Record explicit invoice-delivery consent and its source." });
    const existing = await Consent.findOne({ user: req.user.id, customer: invoice.customer._id });
    const recipient = normalizeIndianNumber(invoice.customer.whatsappNumber) || (!body.optedIn ? existing?.recipient : null);
    if (!recipient)
        return res.status(422).json({ success: false, message: "Set a valid customer WhatsApp number first." });
    await Consent.findOneAndUpdate({ user: req.user.id, customer: invoice.customer._id }, { $set: { recipient, optedIn: body.optedIn, consentSource: body.optedIn ? body.consentSource.trim() : "Owner recorded opt-out", ...(body.optedIn ? { consentAt: new Date() } : { optedOutAt: new Date() }) }, ...(body.optedIn ? { $unset: { optedOutAt: 1 } } : {}) }, { upsert: true, returnDocument: "after", runValidators: true });
    res.json({ success: true });
});
exports.pdf = safe(async (req, res) => {
    await service.snapshot(req.user.id, req.params.invoiceId);
    if (!validId(req.params.deliveryId))
        return res.status(400).json({ success: false, message: "Invalid delivery ID." });
    const job = await Delivery.findOne({ _id: req.params.deliveryId, user: req.user.id, invoice: req.params.invoiceId }).select("+pdf");
    if (!job?.pdf)
        return res.status(404).json({ success: false, message: "PDF has not been generated for this attempt." });
    res.set("Cache-Control", "no-store").set("Content-Disposition", `attachment; filename="${job.filename.replace(/[^a-zA-Z0-9._-]/g, "-")}"`).type("application/pdf").send(job.pdf);
});
exports.verifyWebhook = (req, res) => {
    const c = getInvoiceDeliveryConfig();
    if (!c.verifyToken || req.query["hub.mode"] !== "subscribe" || req.query["hub.verify_token"] !== c.verifyToken || typeof req.query["hub.challenge"] !== "string" || req.query["hub.challenge"].length > 1000)
        return res.sendStatus(403);
    res.type("text/plain").send(req.query["hub.challenge"]);
};
exports.webhook = async (req, res) => {
    const config = getInvoiceDeliveryConfig();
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
        await initializeInvoiceDelivery();
        await initializeWhatsApp();
        const handled = await invoiceWebhook.handle(payload, config);
        // One Meta callback can serve both modules without modifying reminder code.
        const remainder = structuredClone(payload);
        for (const entry of remainder.entry || [])
            for (const change of entry.changes || [])
                if (change.value?.statuses)
                    change.value.statuses = change.value.statuses.filter(s => !handled.has(`${s.id}:${s.status}:${s.timestamp}`));
        await reminderWebhook.handle(remainder, getWhatsAppConfig());
        res.sendStatus(200);
    }
    catch {
        res.sendStatus(503);
    }
};
