const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requireWhatsAppUser, rateLimit } = require("../middleware/whatsappMiddleware");
const { initializeInvoiceDelivery } = require("../middleware/whatsappInvoiceDeliveryMiddleware");
const c = require("../controllers/whatsappAgentController");

async function ensureAgentStorage(req, res, next) {
  try {
    await initializeInvoiceDelivery();
    next();
  } catch {
    res.status(503).json({
      success: false,
      message: "WhatsApp Agent storage is unavailable. No message was sent.",
    });
  }
}

const router = express.Router();
router.use(protect, requireWhatsAppUser, ensureAgentStorage);

router.get("/status", c.status);
router.post("/connect", rateLimit(6), c.connect);
router.post("/disconnect", rateLimit(10), c.disconnect);
router.post("/logout", rateLimit(6), c.logout);
router.put("/settings", rateLimit(10), c.saveSettings);
router.get("/invoices", c.invoices);
router.get("/invoices/:invoiceId/preview", c.preview);
router.post("/invoices/:invoiceId/send-invoice", rateLimit(10), c.sendInvoice);
router.post("/invoices/:invoiceId/send-reminder", rateLimit(10), c.sendReminder);
router.post("/run-reminders", rateLimit(4), c.runReminders);
router.get("/history", c.history);

module.exports = { router };
