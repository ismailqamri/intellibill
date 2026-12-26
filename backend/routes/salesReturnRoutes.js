const express = require("express");
const router = express.Router();

const {
  createSalesReturn,
} = require("../controllers/salesReturnController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("returns:sales"), createSalesReturn);

module.exports = router;