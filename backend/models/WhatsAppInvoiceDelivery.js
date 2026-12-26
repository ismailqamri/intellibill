const mongoose = require("mongoose");
const schema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice", required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer" }, invoiceNumber: String,
    recipient: String, mode: { type: String, enum: ["dry-run", "test", "production", "disabled", "agent"], required: true },
    source: { type: String, enum: ["automatic", "manual"], required: true },
    status: { type: String, enum: ["queued", "sent", "delivered", "read", "failed"], default: "queued" },
    outcome: { type: String, enum: ["pending", "simulated", "accepted", "skipped", "failed", "uncertain"], default: "pending" },
    dedupeKey: String, messageId: String, mediaId: String, phoneNumberId: String, businessAccountId: String,
    templateName: String, templateLanguage: String,
    pdf: { type: Buffer, select: false }, filename: String, pdfSha256: String, invoiceUpdatedAt: Date,
    error: { code: String, message: String }, dispatchStartedAt: Date, acceptedAt: Date, sentAt: Date, deliveredAt: Date, readAt: Date, failedAt: Date,
}, { timestamps: true });
schema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
schema.index({ messageId: 1 }, { unique: true, partialFilterExpression: { messageId: { $type: "string" } } });
schema.index({ status: 1, outcome: 1, dispatchStartedAt: 1, createdAt: 1 });
schema.index({ user: 1, invoice: 1, createdAt: -1 });
module.exports = mongoose.model("WhatsAppInvoiceDelivery", schema);
