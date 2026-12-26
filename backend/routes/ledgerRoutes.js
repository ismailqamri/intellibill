const express = require("express");
const router = express.Router();

const {
  getLedgerEntries,
  getLedgerSummary,
} = require("../controllers/ledgerController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.get("/", protect, requirePermission("accounting:read"), getLedgerEntries);
router.get("/summary", protect, requirePermission("accounting:read"), getLedgerSummary);

module.exports = router;