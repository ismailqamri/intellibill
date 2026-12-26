
const express = require("express");

const router = express.Router();

const {
  getSalesReport,
} = require("../controllers/reports/salesReportController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

// Get Sales Report
router.get("/sales", protect, requirePermission("reports:read"), getSalesReport);

module.exports = router;