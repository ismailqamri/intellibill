const express = require("express");
const router = express.Router();

const {
  createPurchaseReturn,
} = require("../controllers/purchaseReturnController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
router.post("/", protect, requirePermission("returns:purchases"), createPurchaseReturn);

module.exports = router;