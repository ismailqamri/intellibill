const mongoose = require("mongoose");
const User = require("../models/User");
const Reminder = require("../models/WhatsAppReminder");
const Settings = require("../models/WhatsAppSettings");
const Contact = require("../models/WhatsAppContact");
const Event = require("../models/WhatsAppWebhookEvent");
let ready;
function initializeWhatsApp() {
    if (!ready)
        ready = Promise.all([Reminder, Settings, Contact, Event].map(async (Model) => { await Model.init(); await Model.createIndexes(); })).catch((error) => { ready = null; throw error; });
    return ready;
}
async function requireWhatsAppUser(req, res, next) {
    try {
        if (!mongoose.isValidObjectId(req.user?.id) || !await User.exists({ _id: req.user.id }))
            return res.status(401).json({ success: false, message: "Valid user account required." });
        await initializeWhatsApp(); // Enforce unique claims before any dispatch, including first deployment.
        next();
    }
    catch {
        res.status(503).json({ success: false, message: "Reminder storage is unavailable. No message was sent." });
    }
}
function rateLimit(limit = 10, windowMs = 60000) {
    const buckets = new Map();
    return (req, res, next) => {
        const now = Date.now(), key = String(req.user.id);
        for (const [owner, bucket] of buckets)
            if (bucket.until <= now)
                buckets.delete(owner);
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = { count: 0, until: now + windowMs };
            buckets.set(key, bucket);
        }
        if (++bucket.count > limit) {
            res.set("Retry-After", String(Math.ceil((bucket.until - now) / 1000)));
            return res.status(429).json({ success: false, message: "Too many reminder requests. Please wait a minute." });
        }
        next();
    };
}
module.exports = { initializeWhatsApp, requireWhatsAppUser, rateLimit };
