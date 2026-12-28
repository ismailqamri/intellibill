"use client";

import styles from "@/components/directory.module.css";
import RowActionMenu from "@/components/RowActionMenu";
import { parseSupplierList } from "@/lib/supplierResponses";
import { usePurchasePaymentRefresh } from "@/lib/purchasePaymentRefresh";
import { useHasPermission } from "@/lib/usePermission";
import { useGlobalSearchSync } from "@/hooks/useGlobalSearchSync";
import { Building2, IndianRupee, Plus, ReceiptText, Search, UserCheck } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import supplierStyles from "./suppliers.module.css";

type Supplier = {
  _id: string;
  name: string;
  phone: string;
  whatsappNumber?: string;
  email?: string;
  address?: string;
  gstNumber?: string;
  creditDays?: number;
  notes?: string;
  isActive?: boolean;
  createdAt?: string;
};

type SupplierSummary = {
  totalBills: number;
  totalPurchases: number;
  totalPaid: number;
  totalOutstanding: number;
  totalSettlementAdjustments: number;
};

type SupplierForm = {
  name: string;
  phone: string;
  whatsappNumber: string;
  email: string;
  address: string;
  gstNumber: string;
  creditDays: string;
  notes: string;
  isActive: boolean;
};

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const emptyForm: SupplierForm = {
  name: "",
  phone: "",
  whatsappNumber: "",
  email: "",
  address: "",
  gstNumber: "",
  creditDays: "0",
  notes: "",
  isActive: true,
};

function formatCurrency(value: number) {
  return `₹${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("token") || "";
}

async function apiRequest(
  url: string,
  options: RequestInit = {}
) {
  const token = getToken();

  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
}

export default function SuppliersPage() {
  const canWriteSupplier = useHasPermission("suppliers:write");
  const canDeleteSupplier = useHasPermission("suppliers:delete");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [outstandingMap, setOutstandingMap] = useState<
    Record<string, number>
  >({});

  const [loading, setLoading] = useState(true);
  const [suppliersLoaded, setSuppliersLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState("");
  useGlobalSearchSync("/suppliers", setSearch);

  const [showForm, setShowForm] = useState(false);
  const [editingSupplier, setEditingSupplier] =
    useState<Supplier | null>(null);

  const [form, setForm] = useState<SupplierForm>(emptyForm);

  const [selectedSupplier, setSelectedSupplier] =
    useState<Supplier | null>(null);
  const [selectedSummary, setSelectedSummary] =
    useState<SupplierSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [error, setError] = useState("");

  const loadSuppliers = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await apiRequest(`${API_URL}/suppliers`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load suppliers");
      }

      const supplierList = parseSupplierList<Supplier>(data);
      setSuppliers(supplierList);
      setSuppliersLoaded(true);

      const summaries: Record<string, number> = {};

      await Promise.all(
        supplierList.map(async (supplier) => {
          const summaryResponse = await apiRequest(
            `${API_URL}/suppliers/${supplier._id}/summary`
          );

          const summaryData = await summaryResponse.json();

          if (!summaryResponse.ok || summaryData.success !== true || typeof summaryData.totalOutstanding !== "number") {
            throw new Error(summaryData.message || "Supplier balance could not be loaded. Existing records are unchanged.");
          }
          summaries[supplier._id] = summaryData.totalOutstanding;
        })
      );

      setOutstandingMap(summaries);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load suppliers"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadSuppliers(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredSuppliers = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return suppliers;

    return suppliers.filter((supplier) => {
      return (
        supplier.name.toLowerCase().includes(query) ||
        supplier.phone.toLowerCase().includes(query) ||
        (supplier.email || "").toLowerCase().includes(query) ||
        (supplier.gstNumber || "").toLowerCase().includes(query)
      );
    });
  }, [suppliers, search]);

  const balancesAvailable = suppliersLoaded && suppliers.every(supplier => Number.isFinite(outstandingMap[supplier._id]));
  const totalSuppliers = suppliers.length;
  const supplierCount = `${totalSuppliers} ${totalSuppliers === 1 ? "supplier" : "suppliers"}`;

  const activeSuppliers = suppliers.filter(
    (supplier) => supplier.isActive !== false
  ).length;

  const gstRegistered = suppliers.filter(
    (supplier) => (supplier.gstNumber || "").trim().length > 0
  ).length;

  const totalOutstanding = suppliers.reduce(
    (total, supplier) =>
      total + Number(outstandingMap[supplier._id] || 0),
    0
  );

  const openAddForm = () => {
    setEditingSupplier(null);
    setForm(emptyForm);
    setError("");
    setShowForm(true);
  };

  const openEditForm = (supplier: Supplier) => {
    setEditingSupplier(supplier);

    setForm({
      name: supplier.name || "",
      phone: supplier.phone || "",
      whatsappNumber: supplier.whatsappNumber || "",
      email: supplier.email || "",
      address: supplier.address || "",
      gstNumber: supplier.gstNumber || "",
      creditDays: String(supplier.creditDays ?? 0),
      notes: supplier.notes || "",
      isActive: supplier.isActive !== false,
    });

    setError("");
    setShowForm(true);
  };

  const closeForm = () => {
    if (saving) return;

    setShowForm(false);
    setEditingSupplier(null);
    setForm(emptyForm);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!form.name.trim()) {
      setError("Supplier name is required.");
      return;
    }

    if (!form.phone.trim()) {
      setError("Phone number is required.");
      return;
    }

    try {
      setSaving(true);
      setError("");

      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        whatsappNumber: form.whatsappNumber.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        gstNumber: form.gstNumber.trim(),
        creditDays: Number(form.creditDays) || 0,
        notes: form.notes.trim(),
        isActive: form.isActive,
      };

      const url = editingSupplier
        ? `${API_URL}/suppliers/${editingSupplier._id}`
        : `${API_URL}/suppliers`;

      const response = await apiRequest(url, {
        method: editingSupplier ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to save supplier");
      }

      closeForm();
      await loadSuppliers();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save supplier"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (supplier: Supplier) => {
    const confirmed = window.confirm(
      `Delete supplier "${supplier.name}"?`
    );

    if (!confirmed) return;

    try {
      setError("");

      const response = await apiRequest(
        `${API_URL}/suppliers/${supplier._id}`,
        {
          method: "DELETE",
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to delete supplier");
      }

      if (selectedSupplier?._id === supplier._id) {
        setSelectedSupplier(null);
        setSelectedSummary(null);
      }

      await loadSuppliers();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete supplier"
      );
    }
  };

  const openSupplierDetails = async (supplier: Supplier) => {
    setSelectedSupplier(supplier);
    setSelectedSummary(null);
    setSummaryLoading(true);
    setError("");

    try {
      const response = await apiRequest(
        `${API_URL}/suppliers/${supplier._id}/summary`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load supplier summary");
      }

      setSelectedSummary({
        totalBills: Number(data.totalBills) || 0,
        totalPurchases: Number(data.totalPurchases) || 0,
        totalPaid: Number(data.totalPaid) || 0,
        totalSettlementAdjustments: Number(data.totalSettlementAdjustments) || 0,
        totalOutstanding: Number(data.totalOutstanding) || 0,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load supplier summary"
      );
    } finally {
      setSummaryLoading(false);
    }
  };

  usePurchasePaymentRefresh(() => {
    void loadSuppliers();
    if (selectedSupplier) void openSupplierDetails(selectedSupplier);
  });

  const stats = [
    { label: "Total Suppliers", value: suppliersLoaded ? totalSuppliers : "Unavailable", icon: Building2 },
    { label: "Active Suppliers", value: suppliersLoaded ? activeSuppliers : "Unavailable", icon: UserCheck },
    { label: "GST Registered", value: suppliersLoaded ? gstRegistered : "Unavailable", icon: ReceiptText },
    { label: "Outstanding Payable", value: balancesAvailable ? formatCurrency(totalOutstanding) : "Unavailable", icon: IndianRupee },
  ];

  return (
    <main className={styles.page}>
      <header className="ib-hero">
        <div>
          <div className="ib-hello">PURCHASE MANAGEMENT</div>
          <h1>Suppliers</h1>
          <p>Manage suppliers, credit terms, and outstanding purchase balances.</p>
        </div>

        {canWriteSupplier && (
          <button type="button" className="ib-btn-primary" onClick={openAddForm}>
            <Plus size={16} aria-hidden="true" />
            Add Supplier
          </button>
        )}
      </header>

      {error && !showForm && <div className="ib-error" role="alert">{error}</div>}

      <section className={`ib-kpis ${styles.stats}`} aria-label="Supplier summary">
        {stats.map(({ label, value, icon: Icon }) => (
          <article className="ib-kpi" key={label}>
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><Icon size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">{label}</div>
            <div className="ib-kpi-value ib-num">{loading ? "—" : value}</div>
          </article>
        ))}
      </section>

      <section className={`ib-card ${styles.directory}`} aria-labelledby="supplier-directory">
        <div className={`ib-card-head ${styles.directoryHeading}`}>
          <div>
            <h2 id="supplier-directory">Supplier Directory</h2>
            <p>
              {suppliersLoaded
                ? `${filteredSuppliers.length === totalSuppliers ? "" : `${filteredSuppliers.length} of `}${supplierCount}`
                : loading ? "Loading supplier records…" : "Supplier count unavailable"}
            </p>
          </div>

          <div className={styles.search}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search suppliers"
              placeholder="Search suppliers…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className={styles.empty} role="status">Loading suppliers…</div>
        ) : filteredSuppliers.length === 0 ? (
          <div className={styles.empty}>
            <span className="ib-kpi-icon"><Building2 size={16} aria-hidden="true" /></span>
            <h3>{search ? "No suppliers found" : "No suppliers yet"}</h3>
            <p>
              {search
                ? "Try a different search term."
                : "Add your first supplier to start managing purchases."}
            </p>
            {!search && canWriteSupplier && (
              <button type="button" className={styles.secondaryButton} onClick={openAddForm}>
                Add Supplier
              </button>
            )}
          </div>
        ) : (
          <div className={styles.tableWrap} role="region" aria-label="Supplier records">
            <table className={styles.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Supplier</th>
                  <th scope="col" role="columnheader" className={supplierStyles.contactColumn}>Contact</th>
                  <th scope="col" role="columnheader" className={styles.gstinColumn}>GSTIN</th>
                  <th scope="col" role="columnheader" className={supplierStyles.creditColumn}>Credit Terms</th>
                  <th scope="col" role="columnheader" className={`${styles.balanceColumn} ${styles.number}`}>Outstanding Balance</th>
                  <th scope="col" role="columnheader" className={supplierStyles.statusColumn}>Status</th>
                  <th scope="col" role="columnheader" className={styles.actions}>Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {filteredSuppliers.map((supplier) => {
                  const outstanding = outstandingMap[supplier._id];
                  const active = supplier.isActive !== false;

                  return (
                    <tr key={supplier._id} role="row">
                      <td role="cell" className={styles.identity}>
                        <div className={styles.identityContent}>
                          <span className={styles.avatar} aria-hidden="true">
                            {supplier.name.charAt(0).toUpperCase()}
                          </span>
                          <div className={styles.cellStack}>
                            <strong>{supplier.name}</strong>
                            <span className={styles.muted}>{supplier.email || supplier.phone}</span>
                          </div>
                        </div>
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Contact</span>
                        <div className={styles.cellStack}>
                          <span>{supplier.phone}</span>
                          {supplier.whatsappNumber && (
                            <span className={styles.muted}>WhatsApp: {supplier.whatsappNumber}</span>
                          )}
                        </div>
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">GSTIN</span>
                        {supplier.gstNumber || <span className={styles.muted}>Not registered</span>}
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Credit Terms</span>
                        {supplier.creditDays || 0} days
                      </td>
                      <td role="cell" className={styles.number}>
                        <span className={styles.mobileLabel} aria-hidden="true">Outstanding Balance</span>
                        {Number.isFinite(outstanding) ? (
                          <strong className={outstanding > 0 ? styles.outstanding : undefined}>
                            {formatCurrency(outstanding)}
                          </strong>
                        ) : <span className={styles.muted}>Unavailable</span>}
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Status</span>
                        <span className={supplierStyles.status} data-active={active}>
                          {active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td role="cell" className={styles.actions}>
                        <RowActionMenu
                          label={`Actions for supplier ${supplier.name}`}
                          actions={[
                            { label: "View Supplier", onSelect: () => openSupplierDetails(supplier) },
                            canWriteSupplier && { label: "Edit Supplier", onSelect: () => openEditForm(supplier) },
                            canDeleteSupplier && {
                              label: "Delete Supplier",
                              destructive: true,
                              onSelect: () => handleDelete(supplier),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && (
        <div className={`customers-modal-backdrop ${supplierStyles.formBackdrop}`}>
          <div className="customers-modal" role="dialog" aria-modal="true" aria-labelledby="supplier-form-title">
            <div className="customers-modal-header">
              <div>
                <div className="customers-eyebrow">
                  {editingSupplier
                    ? "UPDATE SUPPLIER"
                    : "NEW SUPPLIER"}
                </div>

                <h2 id="supplier-form-title">
                  {editingSupplier
                    ? "Edit Supplier"
                    : "Add Supplier"}
                </h2>
              </div>

              <button
                type="button"
                className="customers-modal-close"
                aria-label="Close"
                onClick={closeForm}
              >
                ×
              </button>
            </div>

            <form
              className="customers-form"
              onSubmit={handleSubmit}
            >
              {error && <div className={`ib-error ${styles.formError}`} role="alert">{error}</div>}
              <div className="customers-form-grid">
                <label>
                  Supplier Name *
                  <input
                    value={form.name}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        name: event.target.value,
                      })
                    }
                    placeholder="Enter supplier name"
                    required
                  />
                </label>

                <label>
                  Phone *
                  <input
                    value={form.phone}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        phone: event.target.value,
                      })
                    }
                    placeholder="Enter phone number"
                    required
                  />
                </label>

                <label>
                  WhatsApp Number
                  <input
                    value={form.whatsappNumber}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        whatsappNumber: event.target.value,
                      })
                    }
                    placeholder="WhatsApp number"
                  />
                </label>

                <label>
                  Email
                  <input
                    type="email"
                    value={form.email}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        email: event.target.value,
                      })
                    }
                    placeholder="supplier@example.com"
                  />
                </label>

                <label>
                  GST Number
                  <input
                    value={form.gstNumber}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        gstNumber: event.target.value,
                      })
                    }
                    placeholder="GSTIN"
                  />
                </label>

                <label>
                  Credit Days
                  <input
                    type="number"
                    min="0"
                    value={form.creditDays}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        creditDays: event.target.value,
                      })
                    }
                    placeholder="0"
                  />
                </label>

                <label className="customers-form-full">
                  Address
                  <textarea
                    value={form.address}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        address: event.target.value,
                      })
                    }
                    placeholder="Supplier address"
                    rows={3}
                  />
                </label>

                <label className="customers-form-full">
                  Notes
                  <textarea
                    value={form.notes}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        notes: event.target.value,
                      })
                    }
                    placeholder="Additional notes"
                    rows={3}
                  />
                </label>

                <label className={`customers-form-full ${supplierStyles.checkbox}`}>
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        isActive: event.target.checked,
                      })
                    }
                  />
                  <span>Supplier is active</span>
                </label>
              </div>

              <div className={styles.dialogActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="ib-btn-primary"
                  disabled={saving}
                >
                  {saving
                    ? "Saving..."
                    : editingSupplier
                    ? "Update Supplier"
                    : "Save Supplier"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedSupplier && (
        <div className="customers-modal-backdrop" inert={showForm}>
          <div className="customers-modal customers-details-modal" role="dialog" aria-modal="true" aria-labelledby="supplier-detail-title">
            <div className="customers-modal-header">
              <div>
                <div className="customers-eyebrow">
                  SUPPLIER DETAILS
                </div>

                <h2 id="supplier-detail-title">{selectedSupplier.name}</h2>
              </div>

              <button
                type="button"
                className="customers-modal-close"
                aria-label="Close"
                onClick={() => {
                  setSelectedSupplier(null);
                  setSelectedSummary(null);
                }}
              >
                ×
              </button>
            </div>

            <div className="customers-details">
              <div className={`customers-details-info ${styles.details}`}>
                <div>
                  <span>Phone</span>
                  <strong>{selectedSupplier.phone}</strong>
                </div>

                <div>
                  <span>WhatsApp</span>
                  <strong>
                    {selectedSupplier.whatsappNumber ||
                      "Not provided"}
                  </strong>
                </div>

                <div>
                  <span>Email</span>
                  <strong>
                    {selectedSupplier.email ||
                      "Not provided"}
                  </strong>
                </div>

                <div>
                  <span>GST Number</span>
                  <strong>
                    {selectedSupplier.gstNumber ||
                      "Not registered"}
                  </strong>
                </div>

                <div>
                  <span>Credit Days</span>
                  <strong>
                    {selectedSupplier.creditDays || 0} days
                  </strong>
                </div>

                <div>
                  <span>Status</span>
                  <strong>
                    {selectedSupplier.isActive !== false
                      ? "Active"
                      : "Inactive"}
                  </strong>
                </div>

                <div className="customers-details-address">
                  <span>Address</span>
                  <strong>
                    {selectedSupplier.address ||
                      "Not provided"}
                  </strong>
                </div>

                {selectedSupplier.notes && (
                  <div className="customers-details-address">
                    <span>Notes</span>
                    <strong>{selectedSupplier.notes}</strong>
                  </div>
                )}
              </div>

              <div className="customers-summary-section">
                <h3>Purchase Account</h3>

                {summaryLoading ? (
                  <div className="customers-summary-loading">
                    Loading account summary...
                  </div>
                ) : selectedSummary ? (
                  <div className="customers-summary-grid">
                    <div>
                      <span>Total Bills</span>
                      <strong>
                        {selectedSummary.totalBills}
                      </strong>
                    </div>

                    <div>
                      <span>Total Purchases</span>
                      <strong>
                        {formatCurrency(
                          selectedSummary.totalPurchases
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>Total Paid</span>
                      <strong>
                        {formatCurrency(
                          selectedSummary.totalPaid
                        )}
                      </strong>
                    </div>

                    {selectedSummary.totalSettlementAdjustments > 0 && <div>
                      <span>Settlement Adjustments · Non-cash</span>
                      <strong>{formatCurrency(selectedSummary.totalSettlementAdjustments)}</strong>
                    </div>}

                    <div>
                      <span>Outstanding</span>
                      <strong className={styles.outstanding}>
                        {formatCurrency(
                          selectedSummary.totalOutstanding
                        )}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="customers-summary-loading">
                    No purchase summary available.
                  </div>
                )}
              </div>

              <div className={styles.dialogActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() =>
                    openEditForm(selectedSupplier)
                  }
                >
                  Edit Supplier
                </button>

                <button
                  type="button"
                  className="ib-btn-primary"
                  onClick={() => {
                    setSelectedSupplier(null);
                    setSelectedSummary(null);
                  }}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}