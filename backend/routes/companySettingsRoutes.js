const express = require("express");
const router = express.Router();

const {
  saveSettings,
  getSettings,
} = require("../controllers/companySettingsController");

const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");

router.post("/", protect, requirePermission("settings:write"), saveSettings);
router.get("/", protect, requirePermission("settings:read"), getSettings);

module.exports = router;
