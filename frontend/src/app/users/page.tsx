"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import { getStoredUser } from "@/lib/auth";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type UserRole } from "@/lib/rbac";
import baseStyles from "../whatsapp/whatsapp.module.css";
import styles from "./users.module.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type TeamUser = {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt?: string;
};

type RoleMatrixItem = {
  id: UserRole;
  label: string;
  description: string;
  permissions: string[];
};

const PERMISSION_ROWS: Array<{ label: string; key: string }> = [
  { label: "Dashboard & Daily Overview", key: "dashboard:view" },
  { label: "Sales Invoicing & Payments", key: "sales:create" },
  { label: "Edit Existing Invoices", key: "sales:edit" },
  { label: "Customers (Create / Edit)", key: "customers:write" },
  { label: "Delete Customers", key: "customers:delete" },
  { label: "Inventory (View Stock)", key: "inventory:read" },
  { label: "Inventory (Create / Edit Products)", key: "inventory:write" },
  { label: "Delete Products", key: "inventory:delete" },
  { label: "Purchase & OCR Bill Entry", key: "purchases:create" },
  { label: "Suppliers (Create / Edit)", key: "suppliers:write" },
  { label: "Delete Suppliers", key: "suppliers:delete" },
  { label: "Predictive Procurement", key: "procurement:read" },
  { label: "Expenses Management", key: "expenses:write" },
  { label: "Accounting Ledger", key: "accounting:read" },
  { label: "Opening Balances", key: "accounting:opening_balance" },
  { label: "Financial & GST Reports", key: "reports:read" },
  { label: "WhatsApp Send (Invoices / Reminders)", key: "whatsapp:send" },
  { label: "WhatsApp Setup (QR / Settings / Sweeps)", key: "whatsapp:manage" },
  { label: "Company Profile & GSTIN Settings", key: "settings:write" },
  { label: "User & Role Management", key: "users:manage" },
];

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}/users${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
      ...options.headers,
    },
    cache: "no-store",
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.message || "User management request failed.");
  }
  return body;
}

async function fetchUsersSnapshot(signal?: AbortSignal) {
  const [usersRes, matrixRes] = await Promise.all([
    api<{ users: TeamUser[] }>("/", { signal }),
    api<{ roles: RoleMatrixItem[] }>("/roles/matrix", { signal }),
  ]);
  return {
    users: usersRes.users || [],
    matrix: matrixRes.roles || [],
  };
}

export default function UsersAndRolesPage() {
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [matrix, setMatrix] = useState<RoleMatrixItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("staff");

  const currentUserId = useMemo(() => {
    if (typeof window === "undefined") return "";
    const stored = getStoredUser();
    return String(stored?._id || stored?.id || "");
  }, []);

  const applySnapshot = useCallback(
    (data: Awaited<ReturnType<typeof fetchUsersSnapshot>>) => {
      setUsers(data.users);
      setMatrix(data.matrix);
    },
    []
  );

  const reload = useCallback(async () => {
    applySnapshot(await fetchUsersSnapshot());
  }, [applySnapshot]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchUsersSnapshot(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) applySnapshot(data);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Could not load users.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [applySnapshot]);

  async function runAction(key: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await work();
      await reload();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Operation failed.");
    } finally {
      setBusy("");
    }
  }

  async function handleCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction("create-user", async () => {
      const res = await api<{ message: string }>("/", {
        method: "POST",
        body: JSON.stringify({ name, email, password, role }),
      });
      setName("");
      setEmail("");
      setPassword("");
      setRole("staff");
      setNotice(res.message);
    });
  }

  const counts = useMemo(() => {
    let admins = 0;
    let managers = 0;
    let staff = 0;
    for (const u of users) {
      if (u.role === "admin") admins += 1;
      else if (u.role === "manager") managers += 1;
      else staff += 1;
    }
    return { total: users.length, admins, managers, staff };
  }, [users]);

  const roleClass = (r: UserRole) =>
    r === "admin"
      ? `${styles.roleBadge} ${styles.roleAdmin}`
      : r === "manager"
        ? `${styles.roleBadge} ${styles.roleManager}`
        : `${styles.roleBadge} ${styles.roleStaff}`;

  const matrixByRole = useMemo(() => {
    const map = new Map<UserRole, Set<string>>();
    for (const item of matrix) {
      map.set(item.id, new Set(item.permissions));
    }
    return map;
  }, [matrix]);

  return (
    <main className={baseStyles.page}>
      <header className={baseStyles.header}>
        <div>
          <div className={baseStyles.eyebrow}>
            <ShieldCheck size={16} /> ROLE-BASED ACCESS CONTROL
          </div>
          <h1>Users &amp; Roles</h1>
          <p>
            Manage team accounts and enforce Admin, Manager, and Staff access controls across
            IntelliBill APIs and pages.
          </p>
        </div>
        <button disabled={!!busy} onClick={() => void runAction("refresh", async () => {})}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>

      {error && (
        <div className={baseStyles.error} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className={baseStyles.notice} role="status">
          {notice}
        </div>
      )}

      {/* Summary metrics */}
      <section className={baseStyles.card} aria-label="Role summary">
        <div className={baseStyles.metrics}>
          <div>
            <span>Total Accounts</span>
            <strong>{counts.total}</strong>
          </div>
          <div>
            <span>Administrators</span>
            <strong>{counts.admins}</strong>
          </div>
          <div>
            <span>Managers</span>
            <strong>{counts.managers}</strong>
          </div>
          <div>
            <span>Staff</span>
            <strong>{counts.staff}</strong>
          </div>
        </div>
      </section>

      {/* Add User Form */}
      <section className={baseStyles.card} aria-label="Create team member">
        <h2>
          <UserPlus size={19} /> Add Team Member
        </h2>
        <p className={baseStyles.muted}>{ROLE_DESCRIPTIONS[role]}</p>
        <form onSubmit={handleCreateUser}>
          <div className={styles.createGrid}>
            <label>
              Full name
              <input
                required
                maxLength={120}
                placeholder="e.g. Ayesha Khan"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                required
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              Password (min 6 chars)
              <input
                type="password"
                required
                minLength={6}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label>
              Role
              <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={baseStyles.formFooter}>
            <span className={baseStyles.muted}>
              Role changes and account deactivations take effect immediately on the next API request.
            </span>
            <button type="submit" disabled={!!busy}>
              <UserPlus size={15} /> {busy === "create-user" ? "Creating…" : "Create User"}
            </button>
          </div>
        </form>
      </section>

      {/* Team Members Table */}
      <section className={baseStyles.card} aria-label="Team accounts">
        <div className={baseStyles.sectionTitle}>
          <h2>
            <Users size={19} /> Team Accounts
          </h2>
          <span className={baseStyles.muted}>{users.length} members</span>
        </div>

        {loading ? (
          <p>Loading team members…</p>
        ) : !users.length ? (
          <div className={baseStyles.empty}>No user accounts found.</div>
        ) : (
          <div className={baseStyles.tableWrap}>
            <table>
              <thead>
                <tr>
                  <th>Name &amp; Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((member) => {
                  const isSelf = member._id === currentUserId;
                  return (
                    <tr key={member._id}>
                      <td>
                        <strong>
                          {member.name}
                          {isSelf && <span className={styles.selfTag}>Current session</span>}
                        </strong>
                        <span>{member.email}</span>
                      </td>
                      <td>
                        <span className={roleClass(member.role)}>{ROLE_LABELS[member.role]}</span>
                      </td>
                      <td>
                        <span
                          className={
                            member.isActive ? styles.statusActive : styles.statusDisabled
                          }
                        >
                          {member.isActive ? "Active" : "Disabled"}
                        </span>
                      </td>
                      <td>
                        <div className={styles.actionsCell}>
                          <select
                            aria-label={`Change role for ${member.name}`}
                            className={styles.roleSelect}
                            disabled={!!busy || isSelf}
                            value={member.role}
                            onChange={(e) => {
                              const nextRole = e.target.value as UserRole;
                              void runAction(`role-${member._id}`, async () => {
                                const res = await api<{ message: string }>(
                                  `/${member._id}/role`,
                                  {
                                    method: "PATCH",
                                    body: JSON.stringify({ role: nextRole }),
                                  }
                                );
                                setNotice(res.message);
                              });
                            }}
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>

                          <button
                            className={baseStyles.subtle}
                            disabled={!!busy || isSelf}
                            onClick={() =>
                              void runAction(`status-${member._id}`, async () => {
                                const res = await api<{ message: string }>(
                                  `/${member._id}/status`,
                                  {
                                    method: "PATCH",
                                    body: JSON.stringify({ isActive: !member.isActive }),
                                  }
                                );
                                setNotice(res.message);
                              })
                            }
                          >
                            {member.isActive ? "Deactivate" : "Activate"}
                          </button>

                          <button
                            className={baseStyles.subtle}
                            disabled={!!busy || isSelf}
                            aria-label={`Delete ${member.name}`}
                            onClick={() => {
                              if (!window.confirm(`Permanently delete ${member.name} (${member.email})?`)) {
                                return;
                              }
                              void runAction(`del-${member._id}`, async () => {
                                const res = await api<{ message: string }>(`/${member._id}`, {
                                  method: "DELETE",
                                });
                                setNotice(res.message);
                              });
                            }}
                          >
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Permission Matrix */}
      <section className={baseStyles.card} aria-label="Role permission matrix">
        <h2>
          <ShieldCheck size={19} /> Role &amp; Permission Matrix
        </h2>
        <p className={baseStyles.muted}>
          Enforced identically on backend Express APIs and frontend navigation/route guards.
        </p>
        <div className={baseStyles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Module / Capability</th>
                <th>Administrator</th>
                <th>Manager</th>
                <th>Staff</th>
              </tr>
            </thead>
            <tbody>
              {PERMISSION_ROWS.map((row) => (
                <tr key={row.key}>
                  <td>
                    <strong>{row.label}</strong>
                  </td>
                  {ROLES.map((r) => {
                    const allowed = matrixByRole.get(r)?.has(row.key) ?? false;
                    return (
                      <td key={r}>
                        <span className={allowed ? styles.matrixCheck : styles.matrixDeny}>
                          {allowed ? "Allowed" : "—"}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
