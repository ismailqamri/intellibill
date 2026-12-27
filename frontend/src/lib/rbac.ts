export type UserRole = "admin" | "manager" | "staff";

export const ROLES: readonly UserRole[] = ["admin", "manager", "staff"] as const;

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Administrator",
  manager: "Manager",
  staff: "Staff",
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin:
    "Full system control: users & roles, company GST/bank profile, opening balances, deletions, accounting, reports, and WhatsApp settings.",
  manager:
    "Operations lead: inventory edits, suppliers, expenses, accounting ledger, reports, procurement, invoice editing, and WhatsApp automation.",
  staff:
    "Daily counter billing: sales invoices, payments, customers, viewing inventory, purchase entry, returns, and sending WhatsApp invoices/reminders.",
};

export const ROLE_PERMISSIONS: Record<UserRole, readonly string[]> = {
  admin: [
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
  ],
  manager: [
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
  ],
  staff: [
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
  ],
};

export const ROUTE_REQUIRED_PERMISSION: ReadonlyArray<{
  prefix: string;
  permission: string;
}> = [
  { prefix: "/users", permission: "users:manage" },
  { prefix: "/settings", permission: "settings:write" },
  { prefix: "/whatsapp-diagnostic", permission: "whatsapp:diagnostic" },
  { prefix: "/accounting", permission: "accounting:read" },
  { prefix: "/sales-prediction", permission: "reports:read" },
  { prefix: "/reports", permission: "reports:read" },
  { prefix: "/expenses", permission: "expenses:read" },
  { prefix: "/procurement", permission: "procurement:read" },
  { prefix: "/whatsapp-agent", permission: "whatsapp:send" },
  { prefix: "/whatsapp", permission: "whatsapp:send" },
  { prefix: "/suppliers", permission: "suppliers:read" },
  { prefix: "/customers", permission: "customers:read" },
  { prefix: "/inventory", permission: "inventory:read" },
  { prefix: "/purchases", permission: "purchases:read" },
  { prefix: "/credit-bills", permission: "sales:read" },
  { prefix: "/invoices", permission: "sales:read" },
  { prefix: "/sales", permission: "sales:read" },
  { prefix: "/", permission: "dashboard:view" },
];

export function normalizeRole(value: unknown): UserRole {
  if (typeof value === "string") {
    const cleaned = value.trim().toLowerCase();
    if (cleaned === "admin" || cleaned === "manager" || cleaned === "staff") {
      return cleaned;
    }
  }
  return "staff";
}

export function hasPermission(role: UserRole, permission: string): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAccessRoute(role: UserRole, pathname: string): boolean {
  if (!pathname || pathname === "/") {
    return hasPermission(role, "dashboard:view");
  }
  for (const rule of ROUTE_REQUIRED_PERMISSION) {
    if (rule.prefix === "/") continue;
    if (pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)) {
      return hasPermission(role, rule.permission);
    }
  }
  return true;
}

export function getUserInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "IB";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
