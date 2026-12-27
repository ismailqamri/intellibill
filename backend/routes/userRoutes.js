const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const userController = require("../controllers/userController");

const router = express.Router();

router.use(protect);

// Any signed-in user can inspect the canonical role/permission matrix
router.get("/roles/matrix", userController.getRolesMatrix);

// Admin-only user & role management endpoints
router.get("/", requirePermission("users:read"), userController.listUsers);
router.post("/", requirePermission("users:manage"), userController.createUser);
router.patch("/:id/role", requirePermission("users:manage"), userController.updateUserRole);
router.patch("/:id/status", requirePermission("users:manage"), userController.updateUserStatus);
router.delete("/:id", requirePermission("users:manage"), userController.deleteUser);

module.exports = router;
