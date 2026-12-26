const express = require("express");
const router = express.Router();

const {
  createProduct,
  getProducts,
  getProduct,
  updateProduct,
  deleteProduct,
} = require("../controllers/productController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("inventory:write"), createProduct);

router.get("/", protect, requirePermission("inventory:read"), getProducts);

router.get("/:id", protect, requirePermission("inventory:read"), getProduct);

router.put("/:id", protect, requirePermission("inventory:write"), updateProduct);

router.delete("/:id", protect, requirePermission("inventory:delete"), deleteProduct);

module.exports = router;