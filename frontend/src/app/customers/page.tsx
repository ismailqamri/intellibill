"use client";

import styles from "@/components/directory.module.css";
import RowActionMenu from "@/components/RowActionMenu";
import { useInvoicePaymentRefresh } from "@/lib/invoicePaymentRefresh";
import { useHasPermission } from "@/lib/usePermission";
import { useGlobalSearchSync } from "@/hooks/useGlobalSearchSync";
import { IndianRupee, Plus, ReceiptText, Search, Users, X } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import customerStyles from "./customers.module.css";

type Customer = {
  _id: string;
  name: string;
  phone: string;
  whatsappNumber?: string;
  email?: string;
  address?: string;
  gstNumber?: string;
  createdAt?: string;
};

type CustomerSummary = {
  customer: Customer;
  totalInvoices: number;
  totalSales: number;
  totalPaid: number;
  totalOutstanding: number;
  totalSettlementAdjustments: number;
};

type CustomerForm = {
  name: string;
  phone: string;
  whatsappNumber: string;
  email: string;
  gstNumber: string;
  address: string;
};

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const emptyForm: CustomerForm = {
  name: "",
  phone: "",
  whatsappNumber: "",
  email: "",
  gstNumber: "",
  address: "",
};

function getToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("token") || "";
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function formatDate(value?: string) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function CustomersPage() {
  const canDeleteCustomer = useHasPermission("customers:delete");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState("");
  useGlobalSearchSync("/customers", setSearch);

  const [showForm, setShowForm] = useState(false);
  const [editingCustomer, setEditingCustomer] =
    useState<Customer | null>(null);

  const [form, setForm] = useState<CustomerForm>(emptyForm);

  const [selectedCustomer, setSelectedCustomer] =
    useState<Customer | null>(null);

  const [summary, setSummary] = useState<CustomerSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function loadCustomers() {
    try {
      setLoading(true);
      setError("");

      const response = await fetch(`${API_URL}/customers`, {
        headers: {
          Authorization: `Bearer ${getToken()}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load customers");
      }

      setCustomers(data.customers || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load customers"
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadCustomers(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return customers;

    return customers.filter((customer) =>
      [
        customer.name,
        customer.phone,
        customer.email,
        customer.gstNumber,
        customer.address,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query))
    );
  }, [customers, search]);

  const customersWithGST = useMemo(
    () =>
      customers.filter(
        (customer) => customer.gstNumber?.trim()
      ).length,
    [customers]
  );

  const [outstandingMap, setOutstandingMap] = useState<
    Record<string, number>
  >({});

  useEffect(() => {
    async function loadOutstanding() {
      if (!customers.length) {
        setOutstandingMap({});
        return;
      }

      const entries = await Promise.all(
        customers.map(async (customer) => {
          try {
            const response = await fetch(
              `${API_URL}/customers/${customer._id}/summary`,
              {
                headers: {
                  Authorization: `Bearer ${getToken()}`,
                },
              }
            );

            const data = await response.json();

            if (!response.ok) {
              return [customer._id, 0] as const;
            }

            return [
              customer._id,
              Number(data.summary?.totalOutstanding || 0),
            ] as const;
          } catch {
            return [customer._id, 0] as const;
          }
        })
      );

      setOutstandingMap(Object.fromEntries(entries));
    }

    loadOutstanding();
  }, [customers]);

  const totalOutstanding = useMemo(
    () =>
      Object.values(outstandingMap).reduce(
        (total, value) => total + Number(value || 0),
        0
      ),
    [outstandingMap]
  );

  function openAddForm() {
    setEditingCustomer(null);
    setForm(emptyForm);
    setError("");
    setSuccess("");
    setShowForm(true);
  }

  function openEditForm(customer: Customer) {
    setEditingCustomer(customer);

    setForm({
      name: customer.name || "",
      phone: customer.phone || "",
      whatsappNumber: customer.whatsappNumber || "",
      email: customer.email || "",
      gstNumber: customer.gstNumber || "",
      address: customer.address || "",
    });

    setError("");
    setSuccess("");
    setShowForm(true);
  }

  function closeForm() {
    if (saving) return;

    setShowForm(false);
    setEditingCustomer(null);
    setForm(emptyForm);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form.name.trim()) {
      setError("Customer name is required.");
      return;
    }

    if (!form.phone.trim()) {
      setError("Phone number is required.");
      return;
    }

    try {
      setSaving(true);
      setError("");
      setSuccess("");

      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        whatsappNumber: form.whatsappNumber.trim(),
        email: form.email.trim(),
        gstNumber: form.gstNumber.trim(),
        address: form.address.trim(),
      };

      const url = editingCustomer
        ? `${API_URL}/customers/${editingCustomer._id}`
        : `${API_URL}/customers`;

      const method = editingCustomer ? "PUT" : "POST";

      const response = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to save customer");
      }

      await loadCustomers();

      setShowForm(false);
      setEditingCustomer(null);
      setForm(emptyForm);

      setSuccess(
        editingCustomer
          ? "Customer updated successfully."
          : "Customer added successfully."
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save customer"
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(customer: Customer) {
    const confirmed = window.confirm(
      `Delete customer "${customer.name}"?`
    );

    if (!confirmed) return;

    try {
      setError("");
      setSuccess("");

      const response = await fetch(
        `${API_URL}/customers/${customer._id}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${getToken()}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to delete customer");
      }

      if (selectedCustomer?._id === customer._id) {
        setSelectedCustomer(null);
        setSummary(null);
      }

      await loadCustomers();

      setSuccess("Customer deleted successfully.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete customer"
      );
    }
  }

  async function openCustomerDetails(customer: Customer) {
    try {
      setSelectedCustomer(customer);
      setSummary(null);
      setSummaryLoading(true);
      setError("");

      const response = await fetch(
        `${API_URL}/customers/${customer._id}/summary`,
        {
          headers: {
            Authorization: `Bearer ${getToken()}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load customer summary");
      }

      setSummary(data.summary || null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load customer summary"
      );
    } finally {
      setSummaryLoading(false);
    }
  }

  useInvoicePaymentRefresh(() => {
    void loadCustomers();
    if (selectedCustomer) void openCustomerDetails(selectedCustomer);
  });

  const stats = [
    { label: "Total Customers", value: customers.length, icon: Users },
    { label: "Customers with GSTIN", value: customersWithGST, icon: ReceiptText },
    { label: "Outstanding Amount", value: formatCurrency(totalOutstanding), icon: IndianRupee },
  ];
  const customerCount = `${customers.length} ${customers.length === 1 ? "customer" : "customers"}`;

  return (
    <main className={styles.page}>
      <header className="ib-hero">
        <div>
          <div className="ib-hello">CUSTOMER MANAGEMENT</div>
          <h1>Customers</h1>
          <p>Manage customer relationships, GST details, and outstanding balances.</p>
        </div>

        <button type="button" className="ib-btn-primary" onClick={openAddForm}>
          <Plus size={16} aria-hidden="true" />
          Add Customer
        </button>
      </header>

      {error && !showForm && (
        <div className={`ib-error ${customerStyles.notice} ${customerStyles.error}`} role="alert">
          {error}
          <button type="button" aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {success && (
        <div className={`${customerStyles.notice} ${customerStyles.success}`} role="status">
          {success}
          <button type="button" aria-label="Dismiss message" onClick={() => setSuccess("")}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <section className={`ib-kpis ${styles.stats} ${customerStyles.stats}`} aria-label="Customer summary">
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

      <section className={`ib-card ${styles.directory}`} aria-labelledby="customer-directory">
        <div className={`ib-card-head ${styles.directoryHeading}`}>
          <div>
            <h2 id="customer-directory">Customer Directory</h2>
            <p>
              {loading
                ? "Loading customer records…"
                : `${filteredCustomers.length === customers.length ? "" : `${filteredCustomers.length} of `}${customerCount}`}
            </p>
          </div>

          <div className={`${styles.search} ${customerStyles.search}`}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search customers"
              placeholder="Search customers…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button type="button" aria-label="Clear customer search" onClick={() => setSearch("")}>
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className={styles.empty} role="status">Loading customers…</div>
        ) : filteredCustomers.length === 0 ? (
          <div className={styles.empty}>
            <span className="ib-kpi-icon"><Users size={16} aria-hidden="true" /></span>
            <h3>{search ? "No customers found" : "No customers yet"}</h3>
            <p>{search ? "Try changing your search." : "Add your first customer to get started."}</p>
            {!search && (
              <button type="button" className={styles.secondaryButton} onClick={openAddForm}>
                Add Customer
              </button>
            )}
          </div>
        ) : (
          <div className={styles.tableWrap} role="region" aria-label="Customer records">
            <table className={styles.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Customer</th>
                  <th scope="col" role="columnheader" className={customerStyles.phoneColumn}>Phone</th>
                  <th scope="col" role="columnheader" className={styles.gstinColumn}>GSTIN</th>
                  <th scope="col" role="columnheader" className={customerStyles.emailColumn}>Email</th>
                  <th scope="col" role="columnheader" className={`${styles.balanceColumn} ${styles.number}`}>Outstanding Balance</th>
                  <th scope="col" role="columnheader" className={customerStyles.dateColumn}>Added Date</th>
                  <th scope="col" role="columnheader" className={styles.actions}>Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {filteredCustomers.map((customer) => {
                  const outstanding = outstandingMap[customer._id] || 0;

                  return (
                    <tr key={customer._id} role="row">
                      <td role="cell" className={styles.identity}>
                        <button type="button" className={`${styles.identityContent} ${customerStyles.customerLink}`}
                          onClick={() => openCustomerDetails(customer)}>
                          <span className={styles.avatar} aria-hidden="true">
                            {customer.name.charAt(0).toUpperCase()}
                          </span>
                          <span className={styles.cellStack}>
                            <strong>{customer.name}</strong>
                            <span className={styles.muted}>{customer.address || "No address"}</span>
                          </span>
                        </button>
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Phone</span>
                        {customer.phone || "—"}
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">GSTIN</span>
                        {customer.gstNumber || <span className={styles.muted}>—</span>}
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Email</span>
                        {customer.email || "—"}
                      </td>
                      <td role="cell" className={styles.number}>
                        <span className={styles.mobileLabel} aria-hidden="true">Outstanding Balance</span>
                        <strong className={Number(outstanding) > 0 ? styles.outstanding : undefined}>
                          {formatCurrency(outstanding)}
                        </strong>
                      </td>
                      <td role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">Added Date</span>
                        {formatDate(customer.createdAt)}
                      </td>
                      <td role="cell" className={styles.actions}>
                        <RowActionMenu
                          label={`Actions for customer ${customer.name}`}
                          actions={[
                            { label: "View Customer", onSelect: () => openCustomerDetails(customer) },
                            { label: "Edit Customer", onSelect: () => openEditForm(customer) },
                            canDeleteCustomer && {
                              label: "Delete Customer",
                              destructive: true,
                              onSelect: () => handleDelete(customer),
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
        <div className="customers-modal-backdrop">
          <div className="customers-modal" role="dialog" aria-modal="true" aria-labelledby="customer-form-title">
            <div className="customers-modal-header">
              <div>
                <h2 id="customer-form-title">
                  {editingCustomer ? "Edit Customer" : "Add Customer"}
                </h2>

                <p>
                  {editingCustomer
                    ? "Update customer information."
                    : "Add a customer to your IntelliBill directory."}
                </p>
              </div>

              <button
                type="button"
                className="customers-modal-close"
                aria-label="Close"
                onClick={closeForm}
                disabled={saving}
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              {error && (
                <div className={`ib-error ${styles.formError} ${customerStyles.notice} ${customerStyles.error}`} role="alert">
                  {error}
                  <button type="button" aria-label="Dismiss error" onClick={() => setError("")}>
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
              <div className="customers-form-grid">
                <label>
                  <span>Name *</span>

                  <input
                    type="text"
                    value={form.name}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        name: event.target.value,
                      })
                    }
                    placeholder="Customer name"
                    required
                  />
                </label>

                <label>
                  <span>Phone *</span>

                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        phone: event.target.value,
                      })
                    }
                    placeholder="Phone number"
                    required
                  />
                </label>

                <label>
                  <span>WhatsApp Number</span>

                  <input
                    type="tel"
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
                  <span>Email</span>

                  <input
                    type="email"
                    value={form.email}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        email: event.target.value,
                      })
                    }
                    placeholder="customer@example.com"
                  />
                </label>

                <label>
                  <span>GST Number</span>

                  <input
                    type="text"
                    value={form.gstNumber}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        gstNumber: event.target.value.toUpperCase(),
                      })
                    }
                    placeholder="GSTIN"
                  />
                </label>

                <label className="customers-form-full">
                  <span>Address</span>

                  <textarea
                    value={form.address}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        address: event.target.value,
                      })
                    }
                    placeholder="Customer address"
                    rows={3}
                  />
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
                    : editingCustomer
                    ? "Update Customer"
                    : "Save Customer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedCustomer && (
        <div className="customers-modal-backdrop">
          <div className="customers-modal customers-details-modal" role="dialog" aria-modal="true" aria-labelledby="customer-detail-title">
            <div className="customers-modal-header">
              <div className="customers-details-heading">
                <span className="customers-large-avatar">
                  {selectedCustomer.name.charAt(0).toUpperCase()}
                </span>

                <div>
                  <h2 id="customer-detail-title">{selectedCustomer.name}</h2>
                  <p>Customer details and account summary</p>
                </div>
              </div>

              <button
                type="button"
                className="customers-modal-close"
                aria-label="Close"
                onClick={() => {
                  setSelectedCustomer(null);
                  setSummary(null);
                }}
              >
                ×
              </button>
            </div>

            <div className={`customers-details-info ${styles.details}`}>
              <div>
                <span>Phone</span>
                <strong>{selectedCustomer.phone || "—"}</strong>
              </div>

              <div>
                <span>WhatsApp</span>
                <strong>
                  {selectedCustomer.whatsappNumber || "—"}
                </strong>
              </div>

              <div>
                <span>Email</span>
                <strong>{selectedCustomer.email || "—"}</strong>
              </div>

              <div>
                <span>GSTIN</span>
                <strong>{selectedCustomer.gstNumber || "—"}</strong>
              </div>

              <div className="customers-details-address">
                <span>Address</span>
                <strong>{selectedCustomer.address || "—"}</strong>
              </div>
            </div>

            <div className="customers-summary-section">
              <h3>Account Summary</h3>

              {summaryLoading ? (
                <div className="customers-summary-loading">
                  Loading account summary...
                </div>
              ) : summary ? (
                <div className="customers-summary-grid">
                  <div>
                    <span>Total Invoices</span>
                    <strong>{summary.totalInvoices}</strong>
                  </div>

                  <div>
                    <span>Total Sales</span>
                    <strong>
                      {formatCurrency(summary.totalSales)}
                    </strong>
                  </div>

                  <div>
                    <span>Total Paid</span>
                    <strong className={customerStyles.paid}>
                      {formatCurrency(summary.totalPaid)}
                    </strong>
                  </div>

                  {summary.totalSettlementAdjustments > 0 && <div><span>Settlement Adjustments · Non-cash</span><strong>{formatCurrency(summary.totalSettlementAdjustments)}</strong></div>}
                  <div>
                    <span>Outstanding Receivable</span>
                    <strong className={styles.outstanding}>
                      {formatCurrency(summary.totalOutstanding)}
                    </strong>
                  </div>
                </div>
              ) : (
                <div className="customers-summary-loading">
                  No summary available.
                </div>
              )}
            </div>

            <div className={styles.dialogActions}>
              <button
                className={styles.secondaryButton}
                onClick={() => {
                  setSelectedCustomer(null);
                  setSummary(null);
                }}
              >
                Close
              </button>

              <button
                className="ib-btn-primary"
                onClick={() => {
                  setSelectedCustomer(null);
                  openEditForm(selectedCustomer);
                }}
              >
                Edit Customer
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
