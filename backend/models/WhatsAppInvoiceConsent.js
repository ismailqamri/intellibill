const mongoose = require("mongoose");
const schema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    recipient: { type: String, required: true }, optedIn: { type: Boolean, default: false },
    consentSource: { type: String, maxlength: 300 }, consentAt: Date, optedOutAt: Date,
}, { timestamps: true });
schema.index({ user: 1, customer: 1 }, { unique: true });
module.exports = mongoose.model("WhatsAppInvoiceConsent", schema);
