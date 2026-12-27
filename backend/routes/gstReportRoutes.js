
const express = require("express");

const router = express.Router();

const {
  getGSTSummary,
} = require("../controllers/reports/gstReportController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const { getReturns } = require("../controllers/reports/gstReturnsController");

router.get("/gst/returns", protect, requirePermission("reports:read"), getReturns);

router.get("/gst", protect, requirePermission("reports:read"), getGSTSummary);

module.exports = router;
