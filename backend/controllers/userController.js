const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const {
  ROLES,
  normalizeRole,
  getPermissionsForRole,
  getRoleMatrix,
} = require("../config/rbac");

const validObjectId = (value) =>
  typeof value === "string" &&
  /^[a-f\d]{24}$/i.test(value) &&
  mongoose.isValidObjectId(value);

function sanitizeUser(user) {
  const role = normalizeRole(user.role) || "staff";
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role,
    isActive: user.isActive !== false,
    permissions: getPermissionsForRole(role),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function createUserController(deps = {}) {
  const UserModel = deps.User || User;
  const hashPassword = deps.hashPassword || ((plain) => bcrypt.hash(plain, 10));

  async function countActiveAdmins(excludeId = null) {
    const filter = {
      role: "admin",
      isActive: { $ne: false },
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    };
    return UserModel.countDocuments(filter);
  }

  const getRolesMatrix = (req, res) => {
    res.json({
      success: true,
      roles: getRoleMatrix(),
    });
  };

  const listUsers = async (req, res) => {
    try {
      const users = await UserModel.find({})
        .select("name email role isActive createdAt updatedAt")
        .sort({ createdAt: -1 })
        .lean();

      res.json({
        success: true,
        count: users.length,
        users: users.map(sanitizeUser),
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: error.message || "Could not load users.",
      });
    }
  };

  const createUser = async (req, res) => {
    try {
      const { name, email, password, role = "staff" } = req.body || {};
      const trimmedName = String(name || "").trim();
      const normalizedEmail = String(email || "").trim().toLowerCase();
      const normalizedRole = normalizeRole(role);

      if (!trimmedName || !normalizedEmail || !password) {
        return res.status(400).json({
          success: false,
          message: "Name, email, and password are required.",
        });
      }

      if (trimmedName.length > 120) {
        return res.status(400).json({
          success: false,
          message: "Name must be 120 characters or fewer.",
        });
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid email address.",
        });
      }

      if (String(password).length < 6) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 6 characters long.",
        });
      }

      if (!normalizedRole) {
        return res.status(400).json({
          success: false,
          message: `Invalid role. Allowed roles: ${ROLES.join(", ")}.`,
        });
      }

      const existing = await UserModel.findOne({ email: normalizedEmail });
      if (existing) {
        return res.status(400).json({
          success: false,
          message: "An account with this email already exists.",
        });
      }

      const hashedPassword = await hashPassword(String(password));
      const created = await UserModel.create({
        name: trimmedName,
        email: normalizedEmail,
        password: hashedPassword,
        role: normalizedRole,
        isActive: true,
      });

      return res.status(201).json({
        success: true,
        message: `${normalizedRole.charAt(0).toUpperCase() + normalizedRole.slice(1)} account created successfully.`,
        user: sanitizeUser(created),
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({
          success: false,
          message: "An account with this email already exists.",
        });
      }
      return res.status(500).json({
        success: false,
        message: "Could not create user account.",
      });
    }
  };

  const updateUserRole = async (req, res) => {
    try {
      const { id } = req.params;
      if (!validObjectId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID.",
        });
      }

      const nextRole = normalizeRole(req.body?.role);
      if (!nextRole) {
        return res.status(400).json({
          success: false,
          message: `Invalid role. Allowed roles: ${ROLES.join(", ")}.`,
        });
      }

      const target = await UserModel.findById(id).select("name email role isActive createdAt updatedAt");
      if (!target) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const isSelf = String(target._id) === String(req.user.id);
      if (target.role === "admin" && nextRole !== "admin") {
        if (isSelf) {
          return res.status(400).json({
            success: false,
            code: "SELF_DEMOTION_BLOCKED",
            message: "You cannot demote your own administrator account.",
          });
        }
        const remainingAdmins = await countActiveAdmins(target._id);
        if (remainingAdmins < 1) {
          return res.status(400).json({
            success: false,
            code: "LAST_ADMIN_PROTECTED",
            message: "At least one active administrator account must remain.",
          });
        }
      }

      target.role = nextRole;
      await target.save();

      return res.json({
        success: true,
        message: `Role updated to ${nextRole}.`,
        user: sanitizeUser(target),
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message || "Could not update user role.",
      });
    }
  };

  const updateUserStatus = async (req, res) => {
    try {
      const { id } = req.params;
      if (!validObjectId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID.",
        });
      }

      if (typeof req.body?.isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be a boolean value.",
        });
      }

      const nextActive = req.body.isActive;
      const target = await UserModel.findById(id).select("name email role isActive createdAt updatedAt");
      if (!target) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const isSelf = String(target._id) === String(req.user.id);
      if (!nextActive && isSelf) {
        return res.status(400).json({
          success: false,
          code: "SELF_DEACTIVATION_BLOCKED",
          message: "You cannot deactivate your own active session.",
        });
      }

      if (!nextActive && target.role === "admin") {
        const remainingAdmins = await countActiveAdmins(target._id);
        if (remainingAdmins < 1) {
          return res.status(400).json({
            success: false,
            code: "LAST_ADMIN_PROTECTED",
            message: "At least one active administrator account must remain.",
          });
        }
      }

      target.isActive = nextActive;
      await target.save();

      return res.json({
        success: true,
        message: nextActive ? "User account activated." : "User account deactivated.",
        user: sanitizeUser(target),
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message || "Could not update user status.",
      });
    }
  };

  const deleteUser = async (req, res) => {
    try {
      const { id } = req.params;
      if (!validObjectId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID.",
        });
      }

      const target = await UserModel.findById(id).select("name email role isActive");
      if (!target) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      if (String(target._id) === String(req.user.id)) {
        return res.status(400).json({
          success: false,
          code: "SELF_DELETE_BLOCKED",
          message: "You cannot delete your own account while signed in.",
        });
      }

      if (target.role === "admin") {
        const remainingAdmins = await countActiveAdmins(target._id);
        if (remainingAdmins < 1) {
          return res.status(400).json({
            success: false,
            code: "LAST_ADMIN_PROTECTED",
            message: "At least one active administrator account must remain.",
          });
        }
      }

      await UserModel.deleteOne({ _id: target._id });

      return res.json({
        success: true,
        message: "User account deleted successfully.",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message || "Could not delete user account.",
      });
    }
  };

  return {
    getRolesMatrix,
    listUsers,
    createUser,
    updateUserRole,
    updateUserStatus,
    deleteUser,
  };
}

module.exports = {
  createUserController,
  sanitizeUser,
  ...createUserController(),
};
