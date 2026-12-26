const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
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

router.get("/status", requirePermission("whatsapp:send"), c.status);
router.post("/connect", requirePermission("whatsapp:manage"), rateLimit(6), c.connect);
router.post("/disconnect", requirePermission("whatsapp:manage"), rateLimit(10), c.disconnect);
router.post("/logout", requirePermission("whatsapp:manage"), rateLimit(6), c.logout);
router.put("/settings", requirePermission("whatsapp:manage"), rateLimit(10), c.saveSettings);
router.get("/invoices", requirePermission("whatsapp:send"), c.invoices);
router.get("/invoices/:invoiceId/preview", requirePermission("whatsapp:send"), c.preview);
router.post("/invoices/:invoiceId/send-invoice", requirePermission("whatsapp:send"), rateLimit(10), c.sendInvoice);
router.post("/invoices/:invoiceId/send-reminder", requirePermission("whatsapp:send"), rateLimit(10), c.sendReminder);
router.post("/run-reminders", requirePermission("whatsapp:manage"), rateLimit(4), c.runReminders);
router.get("/history", requirePermission("whatsapp:send"), c.history);

module.exports = { router };
