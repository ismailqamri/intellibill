const {
  normalizeRole,
  hasAllPermissions,
  hasAnyPermission,
} = require("../config/rbac");

function resolveRequestRole(req) {
  return normalizeRole(req.user?.role);
}

function requireRoles(...allowedRoles) {
  const normalizedAllowed = allowedRoles.map(normalizeRole).filter(Boolean);
  if (!normalizedAllowed.length) {
    throw new Error("requireRoles requires at least one valid role (admin, manager, staff).");
  }

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      });
    }

    const currentRole = resolveRequestRole(req);
    if (!currentRole || !normalizedAllowed.includes(currentRole)) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: `Access denied. Required role: ${normalizedAllowed.join(" or ")}.`,
        currentRole: currentRole || "unknown",
        requiredRoles: normalizedAllowed,
      });
    }

    return next();
  };
}

function requirePermission(...permissions) {
  if (!permissions.length) {
    throw new Error("requirePermission requires at least one permission key.");
  }

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      });
    }

    const currentRole = resolveRequestRole(req);
    if (!currentRole || !hasAllPermissions(currentRole, permissions)) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: `Access denied for role "${currentRole || "unknown"}". Missing required permission: ${permissions.join(", ")}.`,
        currentRole: currentRole || "unknown",
        requiredPermissions: permissions,
      });
    }

    return next();
  };
}

function requireAnyPermission(...permissions) {
  if (!permissions.length) {
    throw new Error("requireAnyPermission requires at least one permission key.");
  }

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      });
    }

    const currentRole = resolveRequestRole(req);
    if (!currentRole || !hasAnyPermission(currentRole, permissions)) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: `Access denied for role "${currentRole || "unknown"}".`,
        currentRole: currentRole || "unknown",
        requiredPermissions: permissions,
      });
    }

    return next();
  };
}

module.exports = {
  requireRoles,
  requirePermission,
  requireAnyPermission,
};
