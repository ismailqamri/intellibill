const crypto = require("node:crypto");
const Reminder = require("../models/WhatsAppReminder");
const Event = require("../models/WhatsAppWebhookEvent");
const Contact = require("../models/WhatsAppContact");
const { getWhatsAppConfig } = require("../config/whatsapp");
const { allowedPriorStatuses, normalizeIndianNumber } = require("../utils/whatsapp");
function createWebhookService(deps = {}) {
    const db = { Reminder, Event, Contact, ...deps };
    async function applyEvent(event) {
        if (event.processedAt)
            return;
        const lookup = { phoneNumberId: event.phoneNumberId, businessAccountId: event.businessAccountId, recipient: event.recipient, mode: { $in: ["test", "production"] } };
        if (event.callbackId && /^[a-f\d]{24}$/i.test(event.callbackId)) {
            lookup._id = event.callbackId;
            lookup.dispatchStartedAt = { $exists: true };
            lookup.$or = [{ messageId: event.messageId }, { messageId: { $exists: false } }];
        }
        else
            lookup.messageId = event.messageId;
        const reminder = await db.Reminder.findOne(lookup);
        if (!reminder) {
            await db.Event.updateOne({ _id: event._id }, { $set: { lastAttemptAt: new Date() } });
            return;
        } // Keep durable inbox entry pending; response/DB may be racing this event.
        const changes = { status: event.status, outcome: event.status === "failed" ? "failed" : "accepted", messageId: event.messageId,
            [`${event.status}At`]: event.timestamp };
        if (event.status === "failed")
            changes.error = { code: event.errorCode || "META_DELIVERY_FAILED", message: "Meta reported delivery failure. Review the error code; no automatic resend was made." };
        await db.Reminder.updateOne({ _id: reminder._id, status: { $in: allowedPriorStatuses[event.status] } }, { $set: changes, ...(event.status !== "failed" ? { $unset: { error: 1 } } : {}) });
        await db.Event.updateOne({ _id: event._id }, { $set: { processedAt: new Date() } });
    }
    async function handle(payload, config = getWhatsAppConfig()) {
        if (payload?.object !== "whatsapp_business_account")
            return;
        for (const entry of payload.entry || []) {
            if (String(entry.id) !== config.businessAccountId)
                continue;
            for (const change of entry.changes || []) {
                if (change.field !== "messages")
                    continue;
                const value = change.value;
                if (String(value?.metadata?.phone_number_id) !== config.phoneNumberId)
                    continue;
                for (const status of value.statuses || []) {
                    if (!allowedPriorStatuses[status.status] || typeof status.id !== "string" || status.id.length > 512)
                        continue;
                    const recipient = normalizeIndianNumber(status.recipient_id);
                    const seconds = Number(status.timestamp);
                    if (!recipient || !Number.isFinite(seconds) || seconds <= 0 || seconds > 8640000000000)
                        continue;
                    const eventKey = crypto.createHash("sha256").update(JSON.stringify([entry.id, config.phoneNumberId, status.id, status.status, status.timestamp])).digest("hex");
                    let event;
                    const record = { eventKey, messageId: status.id, callbackId: typeof status.biz_opaque_callback_data === "string" ? status.biz_opaque_callback_data.slice(0, 100) : undefined,
                        recipient, phoneNumberId: config.phoneNumberId, businessAccountId: config.businessAccountId, status: status.status,
                        timestamp: new Date(seconds * 1000), errorCode: status.errors?.[0]?.code ? String(status.errors[0].code).slice(0, 40) : undefined };
                    try {
                        event = await db.Event.findOneAndUpdate({ eventKey }, { $setOnInsert: record }, { upsert: true, returnDocument: "after" });
                    }
                    catch (error) {
                        if (error.code !== 11000)
                            throw error;
                        event = await db.Event.findOne({ eventKey });
                    }
                    await applyEvent(event);
                }
                // Explicit customer STOP messages revoke consent for this configured business.
                for (const message of value.messages || []) {
                    if (!/^(stop|unsubscribe|opt out)$/i.test(String(message.text?.body || "").trim()))
                        continue;
                    const recipient = normalizeIndianNumber(message.from);
                    const timestamp = Number(message.timestamp);
                    if (!recipient || !config.ownerId || !Number.isFinite(timestamp) || timestamp <= 0)
                        continue;
                    const at = new Date(timestamp * 1000);
                    if (Number.isNaN(at.getTime()))
                        continue;
                    // A delayed old STOP must not override a newer recorded consent.
                    await db.Contact.updateMany({ user: config.ownerId, recipient, $or: [{ consentAt: { $lte: at } }, { consentAt: { $exists: false } }] }, { $set: { optedIn: false, optedOutAt: at } });
                }
            }
        }
    }
    async function reconcile() {
        const events = await db.Event.find({ processedAt: { $exists: false } }).sort({ lastAttemptAt: 1, createdAt: 1 }).limit(100);
        for (const event of events)
            await applyEvent(event);
    }
    return { handle, reconcile, applyEvent };
}
module.exports = { createWebhookService, ...createWebhookService() };
