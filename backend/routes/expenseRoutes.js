const express = require("express");
const router = express.Router();

const {
  createExpense,
  getExpenses,
} = require("../controllers/expenseController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("expenses:write"), createExpense);
router.get("/", protect, requirePermission("expenses:read"), getExpenses);

module.exports = router;