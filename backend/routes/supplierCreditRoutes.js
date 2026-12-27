const express = require("express");
const router = express.Router();

const {
  getSupplierCredits,
  getSupplierCreditSummary,
} = require("../controllers/supplierCreditController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.get("/", protect, requirePermission("purchases:read"), getSupplierCredits);

router.get(
  "/supplier/:id",
  protect,
  requirePermission("purchases:read"),
  getSupplierCreditSummary
);

module.exports = router;