const mongoose = require("mongoose");
const schema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    connectionCheck: { status: String, checkedAt: Date, code: String, message: String },
    businessName: { type: String, trim: true, default: "", maxlength: 120 },
    weeklyEnabled: { type: Boolean, default: false },
    timezone: { type: String, default: "Asia/Kolkata" },
    weekday: { type: Number, min: 0, max: 6, default: 6 },
    reminderTime: { type: String, default: "10:00" },
    businessStart: { type: String, default: "09:00" },
    businessEnd: { type: String, default: "18:00" },
    agentAutoSendInvoices: { type: Boolean, default: false },
    agentWeeklyEnabled: { type: Boolean, default: false },
}, { timestamps: true });
module.exports = mongoose.model("WhatsAppSettings", schema);
