const express = require("express");
const router = express.Router();

const {
  createInvoice,
  addInvoicePayment,
  getInvoiceById,
  getInvoices,
} = require("../controllers/invoiceController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
router.use(protect);
router.post("/", requirePermission("sales:create"), createInvoice);

router.get("/", requirePermission("sales:read"), getInvoices);
router.get("/:id", requirePermission("sales:read"), getInvoiceById);

router.post("/:id/payment", requirePermission("sales:payment"), addInvoicePayment);

module.exports = router;