const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "rbac-test-secret-key";

const {
  ROLES,
  ROLE_PERMISSIONS,
  isValidRole,
  normalizeRole,
  getPermissionsForRole,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  getRoleMatrix,
} = require("../config/rbac");

const {
  requireRoles,
  requirePermission,
  requireAnyPermission,
} = require("../middleware/rbacMiddleware");

const { protect } = require("../middleware/authMiddleware");
const { createUserController } = require("../controllers/userController");
const { DEFAULT_USERS, ensureDefaultUsers } = require("../services/seedDefaultUsers");

function createFakeUserModel(initialUsers = []) {
  const store = initialUsers.map((u) => ({ ...u }));

  function wrap(doc) {
    if (!doc) return null;
    return {
      ...doc,
      async save() {
        const idx = store.findIndex((item) => String(item._id) === String(this._id));
        if (idx >= 0) {
          store[idx] = {
            ...store[idx],
            name: this.name,
            email: this.email,
            role: this.role,
            isActive: this.isActive,
          };
        }
        return this;
      },
    };
  }

  return {
    _store: store,
    find() {
      return {
        select() {
          return {
            sort() {
              return {
                async lean() {
                  return store.map((u) => ({ ...u }));
                },
              };
            },
          };
        },
      };
    },
    async findOne(query) {
      const found = store.find((u) => u.email === query.email);
      return found ? wrap(found) : null;
    },
    findById(id) {
      const found = store.find((u) => String(u._id) === String(id));
      const wrapped = wrap(found);
      return {
        select() {
          return Promise.resolve(wrapped);
        },
        then(resolve, reject) {
          return Promise.resolve(wrapped).then(resolve, reject);
        },
      };
    },
    async countDocuments(filter = {}) {
      return store.filter((u) => {
        if (filter.role && u.role !== filter.role) return false;
        if (filter.isActive && filter.isActive.$ne === false && u.isActive === false) return false;
        if (filter._id && filter._id.$ne && String(u._id) === String(filter._id.$ne)) return false;
        return true;
      }).length;
    },
    async create(payload) {
      const id = `507f1f77bcf86cd799439${String(store.length + 100).slice(-3)}`;
      const created = {
        _id: id,
        name: payload.name,
        email: payload.email,
        password: payload.password,
        role: payload.role,
        isActive: payload.isActive !== false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      store.push(created);
      return wrap(created);
    },
    async deleteOne(query) {
      const idx = store.findIndex((u) => String(u._id) === String(query._id));
      if (idx >= 0) store.splice(idx, 1);
      return { deletedCount: idx >= 0 ? 1 : 0 };
    },
  };
}

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function signToken(role, id = "507f1f77bcf86cd799439011") {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

test("config/rbac defines admin, manager, and staff with strictly tiered permissions", () => {
  assert.deepEqual([...ROLES], ["admin", "manager", "staff"]);
  assert.equal(isValidRole("admin"), true);
  assert.equal(isValidRole("manager"), true);
  assert.equal(isValidRole("staff"), true);
  assert.equal(isValidRole("superadmin"), false);

  assert.equal(normalizeRole("  MANAGER "), "manager");
  assert.equal(normalizeRole("unknown"), null);

  // Admin has exclusive permissions
  assert.equal(hasPermission("admin", "users:manage"), true);
  assert.equal(hasPermission("manager", "users:manage"), false);
  assert.equal(hasPermission("staff", "users:manage"), false);

  assert.equal(hasPermission("admin", "settings:write"), true);
  assert.equal(hasPermission("manager", "settings:write"), false);
  assert.equal(hasPermission("staff", "settings:write"), false);

  assert.equal(hasPermission("admin", "inventory:delete"), true);
  assert.equal(hasPermission("manager", "inventory:delete"), false);
  assert.equal(hasPermission("staff", "inventory:delete"), false);

  assert.equal(hasPermission("admin", "accounting:opening_balance"), true);
  assert.equal(hasPermission("manager", "accounting:opening_balance"), false);
  assert.equal(hasPermission("staff", "accounting:opening_balance"), false);

  // Manager has operational & reporting permissions that staff lacks
  for (const perm of [
    "inventory:write",
    "suppliers:write",
    "sales:edit",
    "expenses:read",
    "expenses:write",
    "accounting:read",
    "reports:read",
    "procurement:read",
    "whatsapp:manage",
  ]) {
    assert.equal(hasPermission("admin", perm), true, `admin should have ${perm}`);
    assert.equal(hasPermission("manager", perm), true, `manager should have ${perm}`);
    assert.equal(hasPermission("staff", perm), false, `staff must NOT have ${perm}`);
  }

  // Staff has daily counter operations & read-only settings for GST PDFs
  for (const perm of [
    "dashboard:view",
    "sales:read",
    "sales:create",
    "sales:payment",
    "customers:read",
    "customers:write",
    "inventory:read",
    "purchases:read",
    "purchases:create",
    "suppliers:read",
    "whatsapp:send",
    "settings:read",
  ]) {
    assert.equal(hasPermission("staff", perm), true, `staff should have ${perm}`);
  }

  assert.equal(hasAnyPermission("staff", ["users:manage", "sales:create"]), true);
  assert.equal(hasAnyPermission("staff", ["users:manage", "reports:read"]), false);
  assert.equal(hasAllPermissions("manager", ["reports:read", "expenses:write"]), true);
  assert.equal(hasAllPermissions("manager", ["reports:read", "users:manage"]), false);

  const matrix = getRoleMatrix();
  assert.equal(matrix.length, 3);
  assert.equal(getPermissionsForRole("invalid").length, 0);
  assert.equal(ROLE_PERMISSIONS.admin.length > ROLE_PERMISSIONS.manager.length, true);
  assert.equal(ROLE_PERMISSIONS.manager.length > ROLE_PERMISSIONS.staff.length, true);
});

test("rbacMiddleware enforces authentication (401) and role/permission checks (403)", () => {
  const adminOnly = requireRoles("admin");
  const managerOrAdmin = requireRoles("admin", "manager");
  const needReports = requirePermission("reports:read");
  const needAnyAdminOrSales = requireAnyPermission("users:manage", "sales:create");

  // Unauthenticated -> 401
  const res401 = makeRes();
  let called = false;
  adminOnly({}, res401, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res401.statusCode, 401);
  assert.equal(res401.body.code, "UNAUTHENTICATED");

  // Staff blocked from admin-only -> 403
  const res403Role = makeRes();
  adminOnly({ user: { id: "1", role: "staff" } }, res403Role, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res403Role.statusCode, 403);
  assert.equal(res403Role.body.code, "FORBIDDEN");
  assert.deepEqual(res403Role.body.requiredRoles, ["admin"]);

  // Manager allowed on managerOrAdmin
  const res200Mgr = makeRes();
  managerOrAdmin({ user: { id: "2", role: "manager" } }, res200Mgr, () => {
    called = true;
  });
  assert.equal(called, true);

  // Staff blocked from reports:read -> 403
  called = false;
  const res403Perm = makeRes();
  needReports({ user: { id: "3", role: "staff" } }, res403Perm, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res403Perm.statusCode, 403);
  assert.equal(res403Perm.body.code, "FORBIDDEN");
  assert.deepEqual(res403Perm.body.requiredPermissions, ["reports:read"]);

  // Staff allowed on requireAnyPermission("users:manage", "sales:create")
  called = false;
  needAnyAdminOrSales({ user: { id: "3", role: "staff" } }, makeRes(), () => {
    called = true;
  });
  assert.equal(called, true);
});

test("userController supports CRUD and enforces self-lockout & last-admin protections", async () => {
  const adminId = "507f1f77bcf86cd799439011";
  const staffId = "507f1f77bcf86cd799439022";
  const fakeUser = createFakeUserModel([
    { _id: adminId, name: "Owner Admin", email: "admin@test.local", role: "admin", isActive: true },
    { _id: staffId, name: "Cashier Staff", email: "staff@test.local", role: "staff", isActive: true },
  ]);

  const ctrl = createUserController({
    User: fakeUser,
    hashPassword: async (pw) => `hashed:${pw}`,
  });

  // 1. Create a manager account
  const createRes = makeRes();
  await ctrl.createUser(
    {
      user: { id: adminId, role: "admin" },
      body: { name: "Store Manager", email: "manager@test.local", password: "Password123", role: "manager" },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  assert.equal(createRes.body.user.role, "manager");
  assert.equal(createRes.body.user.password, undefined);

  // 2. Reject invalid role
  const badRoleRes = makeRes();
  await ctrl.createUser(
    {
      user: { id: adminId, role: "admin" },
      body: { name: "Bad Role", email: "bad@test.local", password: "Password123", role: "root" },
    },
    badRoleRes
  );
  assert.equal(badRoleRes.statusCode, 400);

  // 3. Reject duplicate email
  const dupRes = makeRes();
  await ctrl.createUser(
    {
      user: { id: adminId, role: "admin" },
      body: { name: "Dup", email: "manager@test.local", password: "Password123", role: "staff" },
    },
    dupRes
  );
  assert.equal(dupRes.statusCode, 400);

  // 4. Block self-demotion
  const selfDemoteRes = makeRes();
  await ctrl.updateUserRole(
    { user: { id: adminId, role: "admin" }, params: { id: adminId }, body: { role: "manager" } },
    selfDemoteRes
  );
  assert.equal(selfDemoteRes.statusCode, 400);
  assert.equal(selfDemoteRes.body.code, "SELF_DEMOTION_BLOCKED");

  // 5. Block self-deactivation
  const selfDeactRes = makeRes();
  await ctrl.updateUserStatus(
    { user: { id: adminId, role: "admin" }, params: { id: adminId }, body: { isActive: false } },
    selfDeactRes
  );
  assert.equal(selfDeactRes.statusCode, 400);
  assert.equal(selfDeactRes.body.code, "SELF_DEACTIVATION_BLOCKED");

  // 6. Block self-delete
  const selfDeleteRes = makeRes();
  await ctrl.deleteUser(
    { user: { id: adminId, role: "admin" }, params: { id: adminId } },
    selfDeleteRes
  );
  assert.equal(selfDeleteRes.statusCode, 400);
  assert.equal(selfDeleteRes.body.code, "SELF_DELETE_BLOCKED");

  // 7. Promote staff -> manager, deactivate, reactivate, and delete cleanly
  const promoteRes = makeRes();
  await ctrl.updateUserRole(
    { user: { id: adminId, role: "admin" }, params: { id: staffId }, body: { role: "manager" } },
    promoteRes
  );
  assert.equal(promoteRes.statusCode, 200);
  assert.equal(promoteRes.body.user.role, "manager");

  const deactRes = makeRes();
  await ctrl.updateUserStatus(
    { user: { id: adminId, role: "admin" }, params: { id: staffId }, body: { isActive: false } },
    deactRes
  );
  assert.equal(deactRes.statusCode, 200);
  assert.equal(deactRes.body.user.isActive, false);

  const deleteRes = makeRes();
  await ctrl.deleteUser(
    { user: { id: adminId, role: "admin" }, params: { id: staffId } },
    deleteRes
  );
  assert.equal(deleteRes.statusCode, 200);
  assert.equal(deleteRes.body.success, true);

  // 8. Protect last active admin even if another user ID tries to demote/delete them
  const lastAdminRes = makeRes();
  await ctrl.updateUserRole(
    { user: { id: "507f1f77bcf86cd799439099", role: "admin" }, params: { id: adminId }, body: { role: "staff" } },
    lastAdminRes
  );
  assert.equal(lastAdminRes.statusCode, 400);
  assert.equal(lastAdminRes.body.code, "LAST_ADMIN_PROTECTED");
});

test("HTTP route enforcement separates admin, manager, and staff across protected endpoints", async () => {
  const app = express();
  app.use(express.json());

  app.get("/api/users/roles/matrix", protect, (req, res) => res.json({ success: true, role: req.user.role }));
  app.get("/api/users", protect, requirePermission("users:read"), (req, res) => res.json({ success: true }));
  app.post("/api/settings", protect, requirePermission("settings:write"), (req, res) => res.json({ success: true }));
  app.get("/api/settings", protect, requirePermission("settings:read"), (req, res) => res.json({ success: true }));
  app.post("/api/products", protect, requirePermission("inventory:write"), (req, res) => res.json({ success: true }));
  app.delete("/api/products/:id", protect, requirePermission("inventory:delete"), (req, res) => res.json({ success: true }));
  app.get("/api/reports/gst", protect, requirePermission("reports:read"), (req, res) => res.json({ success: true }));
  app.post("/api/opening-balance", protect, requirePermission("accounting:opening_balance"), (req, res) => res.json({ success: true }));
  app.post("/api/invoices", protect, requirePermission("sales:create"), (req, res) => res.json({ success: true }));
  app.put("/api/invoice-edit/:id", protect, requirePermission("sales:edit"), (req, res) => res.json({ success: true }));
  app.post("/api/whatsapp-agent/connect", protect, requirePermission("whatsapp:manage"), (req, res) => res.json({ success: true }));
  app.post("/api/whatsapp-agent/invoices/:id/send-invoice", protect, requirePermission("whatsapp:send"), (req, res) => res.json({ success: true }));

  const tokens = {
    admin: signToken("admin"),
    manager: signToken("manager"),
    staff: signToken("staff"),
  };

  await withServer(app, async (base) => {
    const req = async (method, path, role) => {
      const headers = role ? { Authorization: `Bearer ${tokens[role]}` } : {};
      const response = await fetch(`${base}${path}`, { method, headers });
      return response.status;
    };

    // Unauthenticated
    assert.equal(await req("GET", "/api/users", null), 401);

    // Admin-only routes
    assert.equal(await req("GET", "/api/users", "admin"), 200);
    assert.equal(await req("GET", "/api/users", "manager"), 403);
    assert.equal(await req("GET", "/api/users", "staff"), 403);

    assert.equal(await req("POST", "/api/settings", "admin"), 200);
    assert.equal(await req("POST", "/api/settings", "manager"), 403);
    assert.equal(await req("POST", "/api/settings", "staff"), 403);

    assert.equal(await req("DELETE", "/api/products/123", "admin"), 200);
    assert.equal(await req("DELETE", "/api/products/123", "manager"), 403);
    assert.equal(await req("DELETE", "/api/products/123", "staff"), 403);

    assert.equal(await req("POST", "/api/opening-balance", "admin"), 200);
    assert.equal(await req("POST", "/api/opening-balance", "manager"), 403);
    assert.equal(await req("POST", "/api/opening-balance", "staff"), 403);

    // Manager + Admin routes
    assert.equal(await req("POST", "/api/products", "admin"), 200);
    assert.equal(await req("POST", "/api/products", "manager"), 200);
    assert.equal(await req("POST", "/api/products", "staff"), 403);

    assert.equal(await req("GET", "/api/reports/gst", "admin"), 200);
    assert.equal(await req("GET", "/api/reports/gst", "manager"), 200);
    assert.equal(await req("GET", "/api/reports/gst", "staff"), 403);

    assert.equal(await req("PUT", "/api/invoice-edit/123", "admin"), 200);
    assert.equal(await req("PUT", "/api/invoice-edit/123", "manager"), 200);
    assert.equal(await req("PUT", "/api/invoice-edit/123", "staff"), 403);

    assert.equal(await req("POST", "/api/whatsapp-agent/connect", "admin"), 200);
    assert.equal(await req("POST", "/api/whatsapp-agent/connect", "manager"), 200);
    assert.equal(await req("POST", "/api/whatsapp-agent/connect", "staff"), 403);

    // Shared daily operations (Admin + Manager + Staff)
    for (const role of ["admin", "manager", "staff"]) {
      assert.equal(await req("GET", "/api/settings", role), 200);
      assert.equal(await req("POST", "/api/invoices", role), 200);
      assert.equal(await req("POST", "/api/whatsapp-agent/invoices/123/send-invoice", role), 200);
      assert.equal(await req("GET", "/api/users/roles/matrix", role), 200);
    }
  });
});

test("actual Express routers enforce RBAC permissions end-to-end", async () => {
  const companySettingsRoutes = require("../routes/companySettingsRoutes");
  const expenseRoutes = require("../routes/expenseRoutes");
  const gstReportRoutes = require("../routes/gstReportRoutes");
  const openingBalanceRoutes = require("../routes/openingBalanceRoutes");
  const userRoutes = require("../routes/userRoutes");
  const invoiceEditRoutes = require("../routes/invoiceEditRoutes");
  const { router: procurementRouter } = require("../procurement/routes");

  const app = express();
  app.use(express.json());
  app.use("/api/settings", companySettingsRoutes);
  app.use("/api/expenses", expenseRoutes);
  app.use("/api/reports", gstReportRoutes);
  app.use("/api/opening-balance", openingBalanceRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/invoice-edit", invoiceEditRoutes);
  app.use("/api/procurement", procurementRouter);

  const staffToken = signToken("staff");
  const managerToken = signToken("manager");

  await withServer(app, async (base) => {
    const call = async (method, path, token) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: method === "POST" || method === "PUT" ? JSON.stringify({}) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    };

    // Staff blocked by real routers with 403 FORBIDDEN before hitting DB
    for (const [method, path] of [
      ["POST", "/api/settings"],
      ["GET", "/api/expenses"],
      ["POST", "/api/expenses"],
      ["GET", "/api/reports/gst"],
      ["GET", "/api/opening-balance"],
      ["POST", "/api/opening-balance"],
      ["GET", "/api/users"],
      ["POST", "/api/users"],
      ["PUT", "/api/invoice-edit/507f1f77bcf86cd799439011"],
      ["GET", "/api/procurement/recommendations"],
    ]) {
      const result = await call(method, path, staffToken);
      assert.equal(result.status, 403, `staff ${method} ${path} should be 403`);
      assert.equal(result.data.code, "FORBIDDEN");
    }

    // Manager blocked from admin-only real routers with 403 FORBIDDEN
    for (const [method, path] of [
      ["POST", "/api/settings"],
      ["POST", "/api/opening-balance"],
      ["GET", "/api/users"],
      ["POST", "/api/users"],
    ]) {
      const result = await call(method, path, managerToken);
      assert.equal(result.status, 403, `manager ${method} ${path} should be 403`);
      assert.equal(result.data.code, "FORBIDDEN");
    }

    // Any authenticated role can fetch the roles matrix
    const matrixRes = await call("GET", "/api/users/roles/matrix", staffToken);
    assert.equal(matrixRes.status, 200);
    assert.equal(matrixRes.data.success, true);
    assert.equal(matrixRes.data.roles.length, 3);
  });
});

test("ensureDefaultUsers seeds admin, manager, and staff idempotently with fixed credentials", async () => {
  const fakeUser = createFakeUserModel([]);

  // First run creates all 3 roles
  const first = await ensureDefaultUsers({
    UserModel: fakeUser,
    hashPassword: async (pw) => `hash:${pw}`,
  });
  assert.equal(DEFAULT_USERS.length, 3);
  assert.equal(first.created.length, 3);
  assert.equal(first.existing.length, 0);
  assert.equal(first.usersByRole.admin.email, "admin@intellibill.local");
  assert.equal(first.usersByRole.manager.email, "manager@intellibill.local");
  assert.equal(first.usersByRole.staff.email, "staff@intellibill.local");

  // Second run is idempotent and does not duplicate or overwrite passwords
  fakeUser._store[0].password = "custom-hash";
  const second = await ensureDefaultUsers({
    UserModel: fakeUser,
    hashPassword: async (pw) => `hash:${pw}`,
  });
  assert.equal(second.created.length, 0);
  assert.equal(second.existing.length, 3);
  assert.equal(fakeUser._store.length, 3);
  assert.equal(fakeUser._store[0].password, "custom-hash");

  // Reset mode restores canonical passwords and active status
  fakeUser._store[1].isActive = false;
  const reset = await ensureDefaultUsers({
    UserModel: fakeUser,
    resetPasswords: true,
    hashPassword: async (pw) => `hash:${pw}`,
  });
  assert.equal(reset.existing.length, 3);
  assert.equal(fakeUser._store[1].isActive, true);
  assert.equal(fakeUser._store[1].role, "manager");
});
