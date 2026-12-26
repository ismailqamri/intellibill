const express = require("express");
const router = express.Router();

const {
  createSupplier,
  getSuppliers,
  getSupplierById,
  updateSupplier,
  deleteSupplier,
  getSupplierSummary,
} = require("../controllers/supplierController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("suppliers:write"), createSupplier);
router.get("/", protect, requirePermission("suppliers:read"), getSuppliers);
router.get("/:id", protect, requirePermission("suppliers:read"), getSupplierById);
router.put("/:id", protect, requirePermission("suppliers:write"), updateSupplier);
router.delete("/:id", protect, requirePermission("suppliers:delete"), deleteSupplier);
router.get("/:id/summary", protect, requirePermission("suppliers:read"), getSupplierSummary);

module.exports = router;