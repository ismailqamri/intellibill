const mongoose = require("mongoose");
// Durable status inbox. No credentials or full incoming message bodies are stored.
const schema = new mongoose.Schema({
    eventKey: { type: String, required: true, unique: true },
    messageId: { type: String, required: true, index: true },
    callbackId: String,
    recipient: String,
    phoneNumberId: String,
    businessAccountId: String,
    status: { type: String, enum: ["sent", "delivered", "read", "failed"], required: true },
    timestamp: Date,
    errorCode: String,
    processedAt: Date,
    lastAttemptAt: { type: Date, default: () => new Date(0) },
}, { timestamps: true });
schema.index({ processedAt: 1, lastAttemptAt: 1 });
module.exports = mongoose.model("WhatsAppWebhookEvent", schema);
