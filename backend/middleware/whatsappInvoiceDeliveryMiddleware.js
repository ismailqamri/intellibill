const Delivery = require("../models/WhatsAppInvoiceDelivery"), Consent = require("../models/WhatsAppInvoiceConsent"), Event = require("../models/WhatsAppInvoiceDeliveryEvent");
const User = require("../models/User");
const mongoose = require("mongoose");
let ready;
function initializeInvoiceDelivery() {
    if (!ready)
        ready = Promise.all([Delivery, Consent, Event].map(async (Model) => { await Model.init(); await Model.createIndexes(); })).catch(error => { ready = null; throw error; });
    return ready;
}
async function requireInvoiceDeliveryUser(req, res, next) {
    try {
        if (!mongoose.isValidObjectId(req.user?.id) || !await User.exists({ _id: req.user.id }))
            return res.status(401).json({ success: false, message: "Valid user required." });
        await initializeInvoiceDelivery();
        next();
    }
    catch {
        res.status(503).json({ success: false, message: "Invoice delivery storage is unavailable." });
    }
}
module.exports = { initializeInvoiceDelivery, requireInvoiceDeliveryUser };
