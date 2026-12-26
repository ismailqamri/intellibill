const mongoose = require("mongoose");
const schema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer" },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice", required: true },
    invoiceNumber: String,
    recipient: { type: String, default: "" },
    businessName: String,
    template: { name: String, language: String, parameters: [String] },
    outstandingAmount: Number,
    dueDate: Date,
    messageId: String,
    phoneNumberId: String,
    businessAccountId: String,
    mode: { type: String, enum: ["dry-run", "test", "production", "disabled", "agent"], required: true },
    source: { type: String, enum: ["manual", "weekly"], required: true },
    status: { type: String, enum: ["queued", "sent", "delivered", "read", "failed"], default: "queued" },
    outcome: { type: String, enum: ["pending", "simulated", "accepted", "skipped", "failed", "uncertain"], default: "pending" },
    error: { code: String, message: String },
    dedupeKey: String,
    dispatchStartedAt: Date,
    acceptedAt: Date,
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    failedAt: Date,
}, { timestamps: true });
schema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
schema.index({ messageId: 1 }, { unique: true, partialFilterExpression: { messageId: { $type: "string" } } });
schema.index({ user: 1, createdAt: -1 });
module.exports = mongoose.model("WhatsAppReminder", schema);
