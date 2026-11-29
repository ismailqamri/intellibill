const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requireWhatsAppUser, rateLimit } = require("../middleware/whatsappMiddleware");
const c = require("../controllers/whatsappController");
const router = express.Router();
router.use(protect, requireWhatsAppUser);
router.get("/status", c.status);
router.post("/connection-check", rateLimit(2), c.checkConnection);
router.get("/settings", c.getSettings);
router.put("/settings", rateLimit(), c.saveSettings);
router.get("/invoices", c.invoices);
router.get("/history", c.history);
router.put("/customers/:customerId/consent", rateLimit(), c.consent);
router.post("/invoices/:invoiceId/remind", rateLimit(5), c.sendReminder);
// Mounted before the global JSON parser: signatures cover the exact received bytes.
const webhookRouter = express.Router();
webhookRouter.get("/", c.verifyWebhook);
webhookRouter.post("/", express.raw({ type: "application/json", limit: "256kb" }), c.receiveWebhook);
module.exports = { router, webhookRouter };
