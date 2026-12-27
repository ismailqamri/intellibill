const express = require("express");
const router = express.Router();

const {
  createCustomer,
  getCustomers,
  getCustomer,
  updateCustomer,
  deleteCustomer,
  getCustomerSummary,
} = require("../controllers/customerController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("customers:write"), createCustomer);

router.get("/", protect, requirePermission("customers:read"), getCustomers);

router.get("/:id", protect, requirePermission("customers:read"), getCustomer);

router.put("/:id", protect, requirePermission("customers:write"), updateCustomer);

router.delete("/:id", protect, requirePermission("customers:delete"), deleteCustomer);

router.get("/:id/summary", protect, requirePermission("customers:read"), getCustomerSummary);

module.exports = router;