const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const { diagnosePhoneNumber } = require("../services/whatsappDiagnosticService");
// No reminder middleware: diagnostics never initialize collections/indexes or start workers.
function createDiagnosticRouter({ diagnose = diagnosePhoneNumber, userExists = id => User.exists({ _id: id }), env = process.env } = {}) {
    const router = express.Router();
    const buckets = new Map();
    router.use(protect, requirePermission("whatsapp:diagnostic"));
    router.post("/phone-number", async (req, res) => {
        res.set("Cache-Control", "no-store");
        const owner = env.WHATSAPP_OWNER_ID;
        if (!/^[a-f\d]{24}$/i.test(owner || "") || String(req.user?.id) !== owner)
            return res.status(403).json({ success: false, message: "Only the configured WHATSAPP_OWNER_ID may run the web diagnostic. The backend CLI is also available." });
        try {
            if (!mongoose.isValidObjectId(req.user.id) || !await userExists(req.user.id))
                return res.status(401).json({ success: false, message: "Valid user account required." });
            const now = Date.now();
            for (const [key, bucket] of buckets)
                if (bucket.until <= now)
                    buckets.delete(key);
            let bucket = buckets.get(owner);
            if (!bucket) {
                bucket = { count: 0, until: now + 60000 };
                buckets.set(owner, bucket);
            }
            if (++bucket.count > 2) {
                res.set("Retry-After", String(Math.ceil((bucket.until - now) / 1000)));
                return res.status(429).json({ success: false, message: "Please wait before running another diagnostic." });
            }
            const result = await diagnose({ env });
            res.json({ success: true, ...result }); // API success means diagnostic completed; inspect authentication separately.
        }
        catch {
            res.status(503).json({ success: false, message: "Diagnostic could not complete. No messages were sent." });
        }
    });
    return router;
}
module.exports = { createDiagnosticRouter, router: createDiagnosticRouter() };
