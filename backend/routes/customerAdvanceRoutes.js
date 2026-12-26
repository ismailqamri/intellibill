const express = require("express");
const router = express.Router();

const {
  createAdvance,
  getAdvances,
  getCustomerAdvanceSummary,
} = require("../controllers/customerAdvanceController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("sales:payment"), createAdvance);
router.get("/", protect, requirePermission("sales:read"), getAdvances);
router.get("/customer/:id", protect, requirePermission("sales:read"), getCustomerAdvanceSummary);

module.exports = router;