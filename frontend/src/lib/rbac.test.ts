import assert from "node:assert/strict";
import test from "node:test";
import {
  canAccessRoute,
  getUserInitials,
  hasPermission,
  normalizeRole,
  ROLES,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
} from "./rbac.ts";

test("defines admin, manager, and staff roles with labels and tiered permissions", () => {
  assert.deepEqual([...ROLES], ["admin", "manager", "staff"]);
  assert.equal(ROLE_LABELS.admin, "Administrator");
  assert.equal(ROLE_LABELS.manager, "Manager");
  assert.equal(ROLE_LABELS.staff, "Staff");
  assert.ok(ROLE_PERMISSIONS.admin.length > ROLE_PERMISSIONS.manager.length);
  assert.ok(ROLE_PERMISSIONS.manager.length > ROLE_PERMISSIONS.staff.length);
});

test("normalizeRole safely falls back to least-privileged staff role", () => {
  assert.equal(normalizeRole("admin"), "admin");
  assert.equal(normalizeRole(" MANAGER "), "manager");
  assert.equal(normalizeRole("Staff"), "staff");
  assert.equal(normalizeRole("owner"), "staff");
  assert.equal(normalizeRole(null), "staff");
  assert.equal(normalizeRole(undefined), "staff");
});

test("hasPermission matches backend RBAC matrix for admin, manager, and staff", () => {
  assert.equal(hasPermission("admin", "users:manage"), true);
  assert.equal(hasPermission("manager", "users:manage"), false);
  assert.equal(hasPermission("staff", "users:manage"), false);

  assert.equal(hasPermission("admin", "settings:write"), true);
  assert.equal(hasPermission("manager", "settings:write"), false);
  assert.equal(hasPermission("staff", "settings:write"), false);

  assert.equal(hasPermission("admin", "inventory:delete"), true);
  assert.equal(hasPermission("manager", "inventory:delete"), false);
  assert.equal(hasPermission("staff", "inventory:delete"), false);

  assert.equal(hasPermission("admin", "inventory:write"), true);
  assert.equal(hasPermission("manager", "inventory:write"), true);
  assert.equal(hasPermission("staff", "inventory:write"), false);

  assert.equal(hasPermission("admin", "reports:read"), true);
  assert.equal(hasPermission("manager", "reports:read"), true);
  assert.equal(hasPermission("staff", "reports:read"), false);

  assert.equal(hasPermission("staff", "sales:create"), true);
  assert.equal(hasPermission("staff", "customers:write"), true);
  assert.equal(hasPermission("staff", "whatsapp:send"), true);
  assert.equal(hasPermission("staff", "whatsapp:manage"), false);
});

test("canAccessRoute guards admin, manager, and staff routes accurately", () => {
  // Admin can access all routes
  for (const path of [
    "/",
    "/sales",
    "/credit-bills",
    "/invoices/123",
    "/purchases",
    "/inventory",
    "/procurement",
    "/customers",
    "/suppliers",
    "/expenses",
    "/accounting",
    "/sales-prediction",
    "/reports",
    "/whatsapp-agent",
    "/whatsapp-diagnostic",
    "/whatsapp",
    "/users",
    "/settings",
  ]) {
    assert.equal(canAccessRoute("admin", path), true, `admin should access ${path}`);
  }

  // Manager can access operational/reporting routes, but NOT admin-only routes
  for (const path of ["/", "/sales", "/inventory", "/procurement", "/expenses", "/accounting", "/sales-prediction", "/reports", "/whatsapp-agent"]) {
    assert.equal(canAccessRoute("manager", path), true, `manager should access ${path}`);
  }
  for (const path of ["/users", "/users/manage", "/settings", "/whatsapp-diagnostic"]) {
    assert.equal(canAccessRoute("manager", path), false, `manager must NOT access ${path}`);
  }

  // Staff can access front-desk routes, but NOT manager/admin routes
  for (const path of ["/", "/sales", "/credit-bills", "/invoices/abc", "/purchases", "/inventory", "/customers", "/suppliers", "/whatsapp-agent", "/whatsapp"]) {
    assert.equal(canAccessRoute("staff", path), true, `staff should access ${path}`);
  }
  for (const path of ["/users", "/settings", "/whatsapp-diagnostic", "/accounting", "/sales-prediction", "/reports", "/expenses", "/procurement"]) {
    assert.equal(canAccessRoute("staff", path), false, `staff must NOT access ${path}`);
  }
});

test("getUserInitials formats single, multi-word, and empty names", () => {
  assert.equal(getUserInitials("Yaala Ruknuddin"), "YR");
  assert.equal(getUserInitials("Admin"), "AD");
  assert.equal(getUserInitials("   "), "IB");
});
