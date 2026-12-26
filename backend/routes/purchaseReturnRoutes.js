const express = require("express");
const router = express.Router();

const {
  createPurchaseReturn,
} = require("../controllers/purchaseReturnController");

const { protect } = require("../middleware/authMiddleware");
router.post("/", protect, createPurchaseReturn);

module.exports = router;