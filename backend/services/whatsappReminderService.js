const Invoice = require("../models/Invoice");
const Contact = require("../models/WhatsAppContact");
const Settings = require("../models/WhatsAppSettings");
const Reminder = require("../models/WhatsAppReminder");
const { getWhatsAppConfig } = require("../config/whatsapp");
const { normalizeIndianNumber, eligibility, inBusinessHours, weeklySlot, weekKey, templateValues } = require("../utils/whatsapp");
const { sendTemplate, WhatsAppError } = require("./whatsappService");
const DEFAULT_SETTINGS = { businessName: "", weeklyEnabled: false, timezone: "Asia/Kolkata", weekday: 6, reminderTime: "10:00", businessStart: "09:00", businessEnd: "18:00" };
function createReminderService(deps = {}) {
    const db = { Invoice, Contact, Settings, Reminder, ...deps };
    const send = deps.sendTemplate || sendTemplate;
    const configProvider = deps.getConfig || getWhatsAppConfig;
    const nowProvider = deps.now || (() => new Date());
    async function snapshot(user, invoiceId) {
        const invoice = await db.Invoice.findOne({ _id: invoiceId, user }).populate("customer");
        if (!invoice)
            throw new WhatsAppError("NOT_FOUND", "Invoice not found in your account.");
        const contact = invoice.customer?._id ? await db.Contact.findOne({ user, customer: invoice.customer._id }) : null;
        const settings = await db.Settings.findOne({ user }) || { ...DEFAULT_SETTINGS };
        return { invoice, contact, settings };
    }
    async function attempt(user, invoiceId, source = "manual") {
        const now = nowProvider(), config = configProvider();
        let { invoice, contact, settings } = await snapshot(user, invoiceId);
        const baseKey = `${config.mode}:${user}:${invoiceId}:${weekKey(now, settings.timezone)}`;
        const reason = eligibility(invoice, contact)
            || (!settings.businessName.trim() ? "BUSINESS_NAME_REQUIRED" : null)
            || (!inBusinessHours(settings, now) ? "OUTSIDE_BUSINESS_HOURS" : null)
            || (source === "weekly" && (!settings.weeklyEnabled || !weeklySlot(settings, now)) ? "SCHEDULE_NOT_DUE" : null)
            || (config.mode !== "dry-run" && String(user) !== config.ownerId ? "ACCOUNT_NOT_ASSIGNED" : null)
            || (config.mode !== "dry-run" && !config.sendingEnabled ? "SENDING_DISABLED" : null)
            || (config.mode === "test" && !config.testRecipients.includes(normalizeIndianNumber(invoice.customer.whatsappNumber)) ? "TEST_RECIPIENT_NOT_ALLOWED" : null);
        const values = invoice.customer?.name ? templateValues(invoice, settings.businessName) : [];
        const data = { user, invoice: invoice._id, customer: invoice.customer?._id, invoiceNumber: invoice.invoiceNumber,
            recipient: normalizeIndianNumber(invoice.customer?.whatsappNumber) || "", businessName: settings.businessName,
            template: { name: config.templateName, language: config.templateLanguage, parameters: values },
            outstandingAmount: invoice.balanceAmount, dueDate: invoice.dueDate, source, mode: config.mode,
            phoneNumberId: config.phoneNumberId, businessAccountId: config.businessAccountId };
        if (reason) {
            const log = { ...data, status: "failed", outcome: "skipped", error: { code: reason, message: reason.replaceAll("_", " ") } };
            if (source === "weekly")
                log.dedupeKey = `skip:${baseKey}:${reason}`;
            let reminder;
            try {
                reminder = await db.Reminder.create(log);
            }
            catch (error) {
                if (error.code !== 11000)
                    throw error;
            }
            return { ok: false, code: reason, reminder };
        }
        let reminder;
        try {
            reminder = await db.Reminder.create({ ...data, dedupeKey: baseKey, status: "queued", outcome: "pending" });
        }
        catch (error) {
            if (error.code !== 11000)
                throw error;
            if (source === "manual")
                await db.Reminder.create({ ...data, status: "failed", outcome: "skipped", error: { code: "DUPLICATE_REMINDER", message: "This invoice already has an attempt reserved for this week and mode." } });
            return { ok: false, code: "DUPLICATE_REMINDER" };
        }
        try {
            // Refresh after the unique claim, immediately before dispatch: payments, cancellation,
            // opt-outs, changed phone numbers and settings must take effect on queued work.
            ({ invoice, contact, settings } = await snapshot(user, invoiceId));
            const changed = eligibility(invoice, contact)
                || (!settings.businessName.trim() ? "BUSINESS_NAME_REQUIRED" : null)
                || (!inBusinessHours(settings, nowProvider()) ? "OUTSIDE_BUSINESS_HOURS" : null)
                || (source === "weekly" && (!settings.weeklyEnabled || !weeklySlot(settings, nowProvider())) ? "SCHEDULE_NOT_DUE" : null);
            if (changed)
                throw new WhatsAppError(changed, changed.replaceAll("_", " "));
            const recipient = normalizeIndianNumber(invoice.customer.whatsappNumber);
            const currentValues = templateValues(invoice, settings.businessName);
            reminder.recipient = recipient;
            reminder.outstandingAmount = invoice.balanceAmount;
            reminder.businessName = settings.businessName;
            reminder.dueDate = invoice.dueDate;
            reminder.template.parameters = currentValues;
            reminder.dispatchStartedAt = nowProvider();
            await reminder.save();
            const result = await send({ recipient, values: currentValues, callbackId: String(reminder._id) }, { config });
            // Atomic update avoids overwriting an early delivered/read webhook.
            if (result.simulated)
                await db.Reminder.updateOne({ _id: reminder._id, status: "queued" }, { $set: { outcome: "simulated" } });
            else {
                await db.Reminder.updateOne({ _id: reminder._id }, { $set: { messageId: result.messageId, acceptedAt: nowProvider() } });
                await db.Reminder.updateOne({ _id: reminder._id, status: "queued" }, { $set: { outcome: "accepted" } });
            }
            reminder = await db.Reminder.findOne({ _id: reminder._id, user });
            return { ok: true, simulated: result.simulated, reminder };
        }
        catch (error) {
            const known = error instanceof WhatsAppError;
            const uncertain = !known || error.uncertain;
            const code = known ? error.code : "DELIVERY_UNCERTAIN";
            const message = known ? error.message : "Dispatch state could not be persisted. Reconcile before retrying; this reservation will not be resent.";
            await db.Reminder.updateOne({ _id: reminder._id, status: "queued" }, { $set: {
                    outcome: uncertain ? "uncertain" : "failed", status: uncertain ? "queued" : "failed",
                    error: { code, message }, ...(uncertain ? {} : { failedAt: nowProvider() }),
                } });
            const stored = await db.Reminder.findOne({ _id: reminder._id, user });
            if (stored && ["sent", "delivered", "read"].includes(stored.status))
                return { ok: true, simulated: false, reminder: stored };
            return { ok: false, code, reminder: stored };
        }
    }
    return { attempt, snapshot };
}
module.exports = { createReminderService, DEFAULT_SETTINGS, ...createReminderService() };
