
const express = require("express");

const router = express.Router();

const {
  getPurchaseReport,
} = require("../controllers/reports/purchaseReportController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

// Get Purchase Report
router.get("/purchases", protect, requirePermission("reports:read"), getPurchaseReport);

module.exports = router;