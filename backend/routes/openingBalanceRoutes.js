const express = require("express");
const router = express.Router();

const {
  createOpeningBalance,
  getOpeningBalance,
} = require("../controllers/openingBalanceController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("accounting:opening_balance"), createOpeningBalance);
router.get("/", protect, requirePermission("accounting:read"), getOpeningBalance);

module.exports = router;