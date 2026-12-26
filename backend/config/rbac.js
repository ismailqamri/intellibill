const ROLES = Object.freeze(["admin", "manager", "staff"]);

const ROLE_METADATA = Object.freeze({
  admin: {
    id: "admin",
    label: "Administrator",
    description:
      "Full system control including user & role management, company GST/bank settings, opening balances, deletions, accounting, reports, and WhatsApp configuration.",
  },
  manager: {
    id: "manager",
    label: "Manager",
    description:
      "Operational leadership with access to inventory edits, suppliers, expenses, accounting ledger, reports, procurement analytics, invoice editing, and WhatsApp automation.",
  },
  staff: {
    id: "staff",
    label: "Staff",
    description:
      "Front-desk billing and daily operations: sales invoicing, customer records, payment collection, viewing inventory, purchase entry, returns, and sending customer WhatsApp invoices/reminders.",
  },
});

const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze([
    "dashboard:view",
    "sales:read",
    "sales:create",
    "sales:edit",
    "sales:payment",
    "returns:sales",
    "customers:read",
    "customers:write",
    "customers:delete",
    "inventory:read",
    "inventory:write",
    "inventory:delete",
    "purchases:read",
    "purchases:create",
    "purchases:payment",
    "returns:purchases",
    "suppliers:read",
    "suppliers:write",
    "suppliers:delete",
    "procurement:read",
    "expenses:read",
    "expenses:write",
    "accounting:read",
    "accounting:opening_balance",
    "reports:read",
    "whatsapp:send",
    "whatsapp:manage",
    "whatsapp:diagnostic",
    "settings:read",
    "settings:write",
    "users:read",
    "users:manage",
  ]),
  manager: Object.freeze([
    "dashboard:view",
    "sales:read",
    "sales:create",
    "sales:edit",
    "sales:payment",
    "returns:sales",
    "customers:read",
    "customers:write",
    "customers:delete",
    "inventory:read",
    "inventory:write",
    "purchases:read",
    "purchases:create",
    "purchases:payment",
    "returns:purchases",
    "suppliers:read",
    "suppliers:write",
    "procurement:read",
    "expenses:read",
    "expenses:write",
    "accounting:read",
    "reports:read",
    "whatsapp:send",
    "whatsapp:manage",
    "settings:read",
  ]),
  staff: Object.freeze([
    "dashboard:view",
    "sales:read",
    "sales:create",
    "sales:payment",
    "returns:sales",
    "customers:read",
    "customers:write",
    "inventory:read",
    "purchases:read",
    "purchases:create",
    "purchases:payment",
    "returns:purchases",
    "suppliers:read",
    "whatsapp:send",
    "settings:read",
  ]),
});

const PERMISSION_SETS = Object.freeze({
  admin: new Set(ROLE_PERMISSIONS.admin),
  manager: new Set(ROLE_PERMISSIONS.manager),
  staff: new Set(ROLE_PERMISSIONS.staff),
});

function isValidRole(role) {
  return typeof role === "string" && ROLES.includes(role);
}

function normalizeRole(role) {
  const cleaned = typeof role === "string" ? role.trim().toLowerCase() : "";
  return isValidRole(cleaned) ? cleaned : null;
}

function getPermissionsForRole(role) {
  const normalized = normalizeRole(role);
  return normalized ? [...ROLE_PERMISSIONS[normalized]] : [];
}

function hasPermission(role, permission) {
  const normalized = normalizeRole(role);
  if (!normalized || typeof permission !== "string") return false;
  return PERMISSION_SETS[normalized].has(permission);
}

function hasAnyPermission(role, permissions) {
  if (!Array.isArray(permissions) || !permissions.length) return false;
  return permissions.some((p) => hasPermission(role, p));
}

function hasAllPermissions(role, permissions) {
  if (!Array.isArray(permissions) || !permissions.length) return false;
  return permissions.every((p) => hasPermission(role, p));
}

function getRoleMatrix() {
  return ROLES.map((roleId) => ({
    ...ROLE_METADATA[roleId],
    permissions: [...ROLE_PERMISSIONS[roleId]],
  }));
}

module.exports = {
  ROLES,
  ROLE_METADATA,
  ROLE_PERMISSIONS,
  isValidRole,
  normalizeRole,
  getPermissionsForRole,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  getRoleMatrix,
};
