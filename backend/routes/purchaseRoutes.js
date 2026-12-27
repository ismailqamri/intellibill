const express = require("express");
const router = express.Router();

const {
  createPurchase,
  getPurchases,
  getPurchaseById,
  addPayment,
  scanPurchaseBill,
  confirmOcrPurchase,
} = require("../controllers/purchaseController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const { uploadBill } = require("../middleware/uploadMiddleware");

router.post("/", protect, requirePermission("purchases:create"), createPurchase);
router.get("/", protect, requirePermission("purchases:read"), getPurchases);
router.get("/:id", protect, requirePermission("purchases:read"), getPurchaseById);
router.post("/:id/payment", protect, requirePermission("purchases:payment"), addPayment);

// OCR purchase routes
router.post("/ocr", protect, requirePermission("purchases:create"), uploadBill.single("bill"), scanPurchaseBill);
router.post("/confirm-ocr", protect, requirePermission("purchases:create"), confirmOcrPurchase);

module.exports = router;