const express = require("express");
const router = express.Router();

const {
  updateInvoice,
} = require("../controllers/invoiceEditController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.put("/:id", protect, requirePermission("sales:edit"), updateInvoice);

module.exports = router;