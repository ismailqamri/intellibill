const crypto = require("node:crypto");
const Delivery = require("../models/WhatsAppInvoiceDelivery"), Event = require("../models/WhatsAppInvoiceDeliveryEvent"), Consent = require("../models/WhatsAppInvoiceConsent");
const Contact = require("../models/WhatsAppContact");
const { getInvoiceDeliveryConfig } = require("../config/whatsappInvoiceDelivery");
const { normalizeIndianNumber, allowedPriorStatuses } = require("../utils/whatsapp");
function createInvoiceWebhook(deps = {}) {
    const db = { Delivery, Event, Consent, Contact, ...deps };
    async function apply(event) {
        if (event.processedAt)
            return;
        const lookup = { phoneNumberId: event.phoneNumberId, businessAccountId: event.businessAccountId, recipient: event.recipient, mode: { $in: ["test", "production"] } };
        if (/^[a-f\d]{24}$/i.test(event.callbackId || ""))
            Object.assign(lookup, { _id: event.callbackId, dispatchStartedAt: { $exists: true }, $or: [{ messageId: event.messageId }, { messageId: { $exists: false } }] });
        else
            lookup.messageId = event.messageId;
        const job = await db.Delivery.findOne(lookup);
        if (!job) {
            await db.Event.updateOne({ _id: event._id }, { $set: { lastAttemptAt: new Date() } });
            return;
        }
        const update = { status: event.status, outcome: event.status === "failed" ? "failed" : "accepted", messageId: event.messageId, [`${event.status}At`]: event.timestamp };
        if (event.status === "failed")
            update.error = { code: event.errorCode || "META_DELIVERY_FAILED", message: "Meta reported invoice delivery failure. No automatic resend was made." };
        await db.Delivery.updateOne({ _id: job._id, status: { $in: allowedPriorStatuses[event.status] } }, { $set: update, ...(event.status !== "failed" ? { $unset: { error: 1 } } : {}) });
        await db.Event.updateOne({ _id: event._id }, { $set: { processedAt: new Date() } });
    }
    async function handle(payload, config = getInvoiceDeliveryConfig()) {
        if (payload?.object !== "whatsapp_business_account")
            return;
        for (const entry of payload.entry || []) {
            if (String(entry.id) !== config.businessAccountId)
                continue;
            for (const change of entry.changes || []) {
                const value = change.value;
                if (change.field !== "messages" || String(value?.metadata?.phone_number_id) !== config.phoneNumberId)
                    continue;
                for (const status of value.statuses || []) {
                    if (!allowedPriorStatuses[status.status] || typeof status.id !== "string" || status.id.length > 512)
                        continue;
                    const callback = typeof status.biz_opaque_callback_data === "string" ? status.biz_opaque_callback_data : "";
                    const tagged = /^invoice:[a-f\d]{24}$/i.test(callback);
                    if (!tagged && !await db.Delivery.exists({ messageId: status.id, phoneNumberId: config.phoneNumberId, businessAccountId: config.businessAccountId }))
                        continue;
                    const recipient = normalizeIndianNumber(status.recipient_id), seconds = Number(status.timestamp);
                    if (!recipient || !Number.isFinite(seconds) || seconds <= 0 || seconds > 8640000000000)
                        continue;
                    const key = crypto.createHash("sha256").update(JSON.stringify([entry.id, config.phoneNumberId, status.id, status.status, status.timestamp])).digest("hex");
                    const record = { eventKey: key, messageId: status.id, callbackId: tagged ? callback.slice(8) : undefined, recipient, phoneNumberId: config.phoneNumberId, businessAccountId: config.businessAccountId, status: status.status, timestamp: new Date(seconds * 1000), errorCode: status.errors?.[0]?.code ? String(status.errors[0].code).slice(0, 40) : undefined };
                    let event;
                    try {
                        event = await db.Event.findOneAndUpdate({ eventKey: key }, { $setOnInsert: record }, { upsert: true, returnDocument: "after" });
                    }
                    catch (error) {
                        if (error.code !== 11000)
                            throw error;
                        event = await db.Event.findOne({ eventKey: key });
                    }
                    await apply(event);
                }
                for (const message of value.messages || []) {
                    if (!/^(stop|unsubscribe|opt out)$/i.test(String(message.text?.body || "").trim()))
                        continue;
                    const recipient = normalizeIndianNumber(message.from), seconds = Number(message.timestamp);
                    if (!recipient || !config.ownerId || !Number.isFinite(seconds) || seconds <= 0 || seconds > 8640000000000)
                        continue;
                    const at = new Date(seconds * 1000);
                    if (Number.isNaN(at.getTime()))
                        continue;
                    const consentFilter = { user: config.ownerId, recipient, $or: [{ consentAt: { $lte: at } }, { consentAt: { $exists: false } }] };
                    const revoke = { $set: { optedIn: false, optedOutAt: at } };
                    // The Agent also consults shared contact consent.
                    await Promise.all([db.Consent.updateMany(consentFilter, revoke), db.Contact.updateMany(consentFilter, revoke)]);
                }
            }
        }
    }
    async function reconcile() { for (const event of await db.Event.find({ processedAt: { $exists: false } }).sort({ lastAttemptAt: 1, createdAt: 1 }).limit(100))
        await apply(event); }
    return { handle, reconcile, apply };
}
module.exports = { createInvoiceWebhook, ...createInvoiceWebhook() };
