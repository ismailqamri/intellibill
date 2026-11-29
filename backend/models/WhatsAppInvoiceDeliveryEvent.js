const mongoose = require("mongoose");
const schema = new mongoose.Schema({ eventKey: { type: String, required: true, unique: true }, messageId: String, callbackId: String,
    recipient: String, phoneNumberId: String, businessAccountId: String, status: String, timestamp: Date, errorCode: String,
    processedAt: Date, lastAttemptAt: { type: Date, default: () => new Date(0) } }, { timestamps: true });
schema.index({ processedAt: 1, lastAttemptAt: 1 });
module.exports = mongoose.model("WhatsAppInvoiceDeliveryEvent", schema);
