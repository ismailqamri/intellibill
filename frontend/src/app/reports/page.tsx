"use client";
import DateField from "@/components/DateField";
import directory from "@/components/directory.module.css";
import { FinanceCell, MetricCard } from "@/components/FinancialDisplay";
import styles from "@/components/financial.module.css";
import reportStyles from "./reports.module.css";
import Link from "next/link";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  FileText,
  IndianRupee,
  RefreshCw,
  Receipt,
  TrendingUp,
} from "lucide-react";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type ReportTab = "sales" | "purchases" | "gst";

type SalesSummary = {
  invoiceCount: number;
  taxableAmount: number;
  totalTax: number;
  grandTotal: number;
  paidAmount: number;
  balanceAmount: number;
};

type PurchaseSummary = {
  purchaseCount: number;
  taxableAmount: number;
  totalTax: number;
  grandTotal: number;
  paidAmount: number;
  balanceAmount: number;
};

function pendingBills<T extends { _id: string; balanceAmount?: number; paymentStatus?: string; status?: string }>(rows: T[] = []) {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (seen.has(row._id) || !(Number(row.balanceAmount) > 0)) return false;
    if (row.status === "CANCELLED" || ["PAID", "SETTLED", "CANCELLED"].includes(row.paymentStatus || "")) return false;
    seen.add(row._id);
    return true;
  });
}

type Customer = {
  name?: string;
  phone?: string;
};

type Invoice = {
  _id: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  grandTotal?: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  customer?: Customer;
};

type Supplier = {
  name?: string;
  phone?: string;
};

type Purchase = {
  _id: string;
  billNumber?: string;
  purchaseDate?: string;
  grandTotal?: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  supplier?: Supplier;
};

type GSTBlock = {
  invoiceCount?: number;
  purchaseCount?: number;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
  grandTotal: number;
};

type GSTReport = {
  sales: GSTBlock;
  purchases: GSTBlock;
  netGST: {
    taxableAmount: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
  };
  note?: string;
};

function formatCurrency(value: number | undefined) {
  return `₹${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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

function statusClass(status?: string) {
  switch (status) {
    case "PAID":
      return `${styles.badge} ${styles.good}`;
    case "PARTIAL":
      return `${styles.badge} ${styles.warn}`;
    case "PENDING":
      return `${styles.badge} ${styles.bad}`;
    default:
      return styles.badge;
  }
}

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<ReportTab>("sales");

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [salesSummary, setSalesSummary] =
    useState<SalesSummary | null>(null);


  const [invoices, setInvoices] = useState<Invoice[]>([]);

  const [purchaseSummary, setPurchaseSummary] =
    useState<PurchaseSummary | null>(null);


  const [purchases, setPurchases] = useState<Purchase[]>([]);

  const [gstReport, setGstReport] = useState<GSTReport | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const queryString = useMemo(() => {
    const params = new URLSearchParams();

    if (from) params.set("from", from);
    if (to) params.set("to", to);

    const query = params.toString();

    return query ? `?${query}` : "";
  }, [from, to]);

  const fetchReports = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const token = localStorage.getItem("token");

      if (!token) {
        throw new Error("Authentication token not found.");
      }

      const headers = {
        Authorization: `Bearer ${token}`,
      };

      const [salesResponse, purchasesResponse, gstResponse] =
        await Promise.all([
          fetch(`${API_URL}/reports/sales${queryString}`, { headers }),
          fetch(`${API_URL}/reports/purchases${queryString}`, {
            headers,
          }),
          fetch(`${API_URL}/reports/gst${queryString}`, { headers }),
        ]);

      const [salesData, purchasesData, gstData] =
        await Promise.all([
          salesResponse.json(),
          purchasesResponse.json(),
          gstResponse.json(),
        ]);

      if (!salesResponse.ok || !salesData.success) {
        throw new Error(
          salesData.message || "Failed to load sales report."
        );
      }

      if (!purchasesResponse.ok || !purchasesData.success) {
        throw new Error(
          purchasesData.message || "Failed to load purchase report."
        );
      }

      if (!gstResponse.ok || !gstData.success) {
        throw new Error(
          gstData.message || "Failed to load GST report."
        );
      }

      setSalesSummary(salesData.summary);
      setInvoices(pendingBills<Invoice>(salesData.invoices));

      setPurchaseSummary(purchasesData.summary);
      setPurchases(pendingBills<Purchase>(purchasesData.purchases));

      setGstReport({
        sales: gstData.sales,
        purchases: gstData.purchases,
        netGST: gstData.netGST,
        note: gstData.note,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load reports."
      );
    } finally {
      setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    const timer = window.setTimeout(fetchReports, 150);
    return () => window.clearTimeout(timer);
  }, [fetchReports]);

  const handleReset = () => {
    setFrom("");
    setTo("");
  };


  return (
    <main className={directory.page}>
      <header className="ib-hero">
        <div>
          <div className="ib-hello">BUSINESS INTELLIGENCE</div>
          <h1>Reports</h1>
          <p>Review sales, purchases, and GST performance across your business.</p>
        </div>

        <div className={styles.controls}>
          <Link href="/sales-prediction" className="ib-btn-primary">
            <TrendingUp size={16} aria-hidden="true" />
            Sales Prediction
          </Link>
          <button type="button" className={styles.button} onClick={fetchReports} disabled={loading}>
            <RefreshCw size={16} aria-hidden="true" className={loading ? reportStyles.spin : undefined} />
            Refresh
          </button>
        </div>
      </header>

      <section className={`ib-card ${directory.directory} ${styles.section}`} aria-labelledby="report-period">
        <div className={`ib-card-head ${styles.heading}`}>
          <h2 id="report-period" className={reportStyles.periodTitle}>
            <CalendarDays size={16} aria-hidden="true" />
            Report Period
          </h2>
        </div>

        <div className={`${styles.filters} ${reportStyles.periodFilters}`}>
          <label>
            <span>From</span>
            <DateField label="From" value={from} max={to} onChange={setFrom} />
          </label>

          <label>
            <span>To</span>
            <DateField label="To" value={to} min={from} onChange={setTo} />
          </label>

          <button
            type="button"
            className="ib-btn-primary"
            onClick={fetchReports}
            disabled={loading}
          >
            Apply Filter
          </button>

          <button
            type="button"
            className={styles.button}
            onClick={handleReset}
          >
            Reset
          </button>
        </div>
      </section>

      {error && (
        <div className="ib-error" role="alert">
          <strong>Unable to load reports.</strong>
          <p>{error}</p>
        </div>
      )}

      <div className={reportStyles.tabs} role="group" aria-label="Report type">
        <button
          type="button"
          aria-pressed={activeTab === "sales"}
          onClick={() => setActiveTab("sales")}
        >
          <TrendingUp size={16} aria-hidden="true" />
          Sales Report
        </button>

        <button
          type="button"
          aria-pressed={activeTab === "purchases"}
          onClick={() => setActiveTab("purchases")}
        >
          <Receipt size={16} aria-hidden="true" />
          Purchase Report
        </button>

        <button
          type="button"
          aria-pressed={activeTab === "gst"}
          onClick={() => setActiveTab("gst")}
        >
          <IndianRupee size={16} aria-hidden="true" />
          GST Report
        </button>
      </div>

      {loading ? (
        <section className={`ib-card ${directory.empty}`} role="status">
          <RefreshCw size={22} className={reportStyles.spin} aria-hidden="true" />
          <span>Loading reports...</span>
        </section>
      ) : (
        <>
          {activeTab === "sales" && (
            <section className={styles.section}>
              <div className={`ib-card-head ${styles.heading} ${reportStyles.sectionHeading}`}>
                <div>
                  <h2>Sales Report</h2>
                  <p>
                    Sales invoices and payment collection for the
                    selected period.
                  </p>
                </div>
              </div>

              <div className={`ib-kpis ${directory.stats} ${styles.three}`}>
                <SummaryCard
                  label="Invoices"
                  value={String(salesSummary?.invoiceCount || 0)}
                />

                <SummaryCard
                  label="Taxable Amount"
                  value={formatCurrency(
                    salesSummary?.taxableAmount
                  )}
                />

                <SummaryCard
                  label="Total GST"
                  value={formatCurrency(salesSummary?.totalTax)}
                />

                <SummaryCard
                  label="Grand Total"
                  value={formatCurrency(salesSummary?.grandTotal)}
                  highlight
                />

                <SummaryCard
                  label="Paid Amount"
                  value={formatCurrency(salesSummary?.paidAmount)}
                />

                <SummaryCard
                  label="Outstanding"
                  value={formatCurrency(
                    salesSummary?.balanceAmount
                  )}
                />
              </div>

              <div className={`ib-card ${directory.directory}`}>
                <div className={`ib-card-head ${styles.heading}`}>
                  <h3 id="pending-sales">Pending bills</h3>
                  <p>{invoices.length} invoices</p>
                </div>

                <div className={directory.tableWrap}>
                  <table className={`${directory.table} ${styles.table}`} role="table" aria-labelledby="pending-sales">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">Invoice</th>
                        <th scope="col" role="columnheader">Date</th>
                        <th scope="col" role="columnheader" className={styles.wide}>Customer</th>
                        <th scope="col" role="columnheader" className={directory.number}>Total</th>
                        <th scope="col" role="columnheader" className={directory.number}>Paid</th>
                        <th scope="col" role="columnheader" className={directory.number}>Balance</th>
                        <th scope="col" role="columnheader">Status</th>
                      </tr>
                    </thead>

                    <tbody role="rowgroup">
                      {invoices.length === 0 ? (
                        <tr role="row">
                          <td colSpan={7} className={styles.message} role="cell">
                            <EmptyState text="No pending bills for this period." />
                          </td>
                        </tr>
                      ) : (
                        invoices.map((invoice) => (
                          <tr role="row" key={invoice._id}>
                            <FinanceCell className={styles.fullCell}>
                              <strong>
                                <Link className={styles.recordLink} href={`/invoices/${invoice._id}`}>{invoice.invoiceNumber || "—"}</Link>
                              </strong>
                            </FinanceCell>

                            <FinanceCell label="Date">{formatDate(invoice.invoiceDate)}</FinanceCell>

                            <FinanceCell label="Customer">
                              <div className={directory.cellStack}>
                                <strong>
                                  {invoice.customer?.name || "Walk-in"}
                                </strong>

                                {invoice.customer?.phone && (
                                  <span className={directory.muted}>
                                    {invoice.customer.phone}
                                  </span>
                                )}
                              </div>
                            </FinanceCell>

                            <FinanceCell label="Total" numeric>
                              {formatCurrency(invoice.grandTotal)}
                            </FinanceCell>

                            <FinanceCell label="Paid" numeric>
                              {formatCurrency(invoice.paidAmount)}
                            </FinanceCell>

                            <FinanceCell label="Balance" numeric>
                              {formatCurrency(invoice.balanceAmount)}
                            </FinanceCell>

                            <FinanceCell label="Status">
                              <span
                                className={statusClass(
                                  invoice.paymentStatus
                                )}
                              >
                                {invoice.paymentStatus || "—"}
                              </span>
                            </FinanceCell>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {activeTab === "purchases" && (
            <section className={styles.section}>
              <div className={`ib-card-head ${styles.heading} ${reportStyles.sectionHeading}`}>
                <div>
                  <h2>Purchase Report</h2>
                  <p>
                    Supplier purchases and payment obligations for
                    the selected period.
                  </p>
                </div>
              </div>

              <div className={`ib-kpis ${directory.stats} ${styles.three}`}>
                <SummaryCard
                  label="Purchases"
                  value={String(
                    purchaseSummary?.purchaseCount || 0
                  )}
                />

                <SummaryCard
                  label="Taxable Amount"
                  value={formatCurrency(
                    purchaseSummary?.taxableAmount
                  )}
                />

                <SummaryCard
                  label="Total GST"
                  value={formatCurrency(
                    purchaseSummary?.totalTax
                  )}
                />

                <SummaryCard
                  label="Grand Total"
                  value={formatCurrency(
                    purchaseSummary?.grandTotal
                  )}
                  highlight
                />

                <SummaryCard
                  label="Paid Amount"
                  value={formatCurrency(
                    purchaseSummary?.paidAmount
                  )}
                />

                <SummaryCard
                  label="Outstanding"
                  value={formatCurrency(
                    purchaseSummary?.balanceAmount
                  )}
                />
              </div>

              <div className={`ib-card ${directory.directory}`}>
                <div className={`ib-card-head ${styles.heading}`}>
                  <h3 id="pending-purchases">Pending bills</h3>
                  <p>{purchases.length} purchases</p>
                </div>

                <div className={directory.tableWrap}>
                  <table className={`${directory.table} ${styles.table}`} role="table" aria-labelledby="pending-purchases">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">Bill Number</th>
                        <th scope="col" role="columnheader">Date</th>
                        <th scope="col" role="columnheader" className={styles.wide}>Supplier</th>
                        <th scope="col" role="columnheader" className={directory.number}>Total</th>
                        <th scope="col" role="columnheader" className={directory.number}>Paid</th>
                        <th scope="col" role="columnheader" className={directory.number}>Balance</th>
                        <th scope="col" role="columnheader">Status</th>
                      </tr>
                    </thead>

                    <tbody role="rowgroup">
                      {purchases.length === 0 ? (
                        <tr role="row">
                          <td colSpan={7} className={styles.message} role="cell">
                            <EmptyState text="No pending bills for this period." />
                          </td>
                        </tr>
                      ) : (
                        purchases.map((purchase) => (
                          <tr role="row" key={purchase._id}>
                            <FinanceCell className={styles.fullCell}>
                              <strong>
                                {purchase.billNumber || "—"}
                              </strong>
                            </FinanceCell>

                            <FinanceCell label="Date">
                              {formatDate(purchase.purchaseDate)}
                            </FinanceCell>

                            <FinanceCell label="Supplier">
                              <div className={directory.cellStack}>
                                <strong>
                                  {purchase.supplier?.name || "—"}
                                </strong>

                                {purchase.supplier?.phone && (
                                  <span className={directory.muted}>
                                    {purchase.supplier.phone}
                                  </span>
                                )}
                              </div>
                            </FinanceCell>

                            <FinanceCell label="Total" numeric>
                              {formatCurrency(purchase.grandTotal)}
                            </FinanceCell>

                            <FinanceCell label="Paid" numeric>
                              {formatCurrency(purchase.paidAmount)}
                            </FinanceCell>

                            <FinanceCell label="Balance" numeric>
                              {formatCurrency(
                                purchase.balanceAmount
                              )}
                            </FinanceCell>

                            <FinanceCell label="Status">
                              <span
                                className={statusClass(
                                  purchase.paymentStatus
                                )}
                              >
                                {purchase.paymentStatus || "—"}
                              </span>
                            </FinanceCell>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {activeTab === "gst" && gstReport && (
            <section className={styles.section}>
              <div className={`ib-card-head ${styles.heading} ${reportStyles.sectionHeading}`}>
                <div>
                  <h2>GST Report</h2>
                  <p>
                    GST collected on sales compared with GST paid on
                    purchases.
                  </p>
                </div>
              </div>

              <div className={reportStyles.gstGrid}>
                <GSTColumn
                  title="Sales GST"
                  subtitle={`${gstReport.sales.invoiceCount || 0} invoices`}
                  data={gstReport.sales}
                />

                <GSTColumn
                  title="Purchase GST"
                  subtitle={`${gstReport.purchases.purchaseCount || 0} purchases`}
                  data={gstReport.purchases}
                />

                <div className={`ib-card ${reportStyles.gstColumn} ${styles.featured}`}>
                  <div className={`ib-card-head ${styles.heading}`}>
                    <div>
                      <h3>Net GST</h3>
                      <p>Output − Input</p>
                    </div>
                  </div>

                  <div className={reportStyles.gstValues}>
                    <GSTRow
                      label="Taxable Amount"
                      value={formatCurrency(
                        gstReport.netGST.taxableAmount
                      )}
                    />

                    <GSTRow
                      label="CGST"
                      value={formatCurrency(
                        gstReport.netGST.cgst
                      )}
                    />

                    <GSTRow
                      label="SGST"
                      value={formatCurrency(
                        gstReport.netGST.sgst
                      )}
                    />

                    <GSTRow
                      label="IGST"
                      value={formatCurrency(
                        gstReport.netGST.igst
                      )}
                    />

                    <GSTRow
                      label="Total GST"
                      value={formatCurrency(
                        gstReport.netGST.totalTax
                      )}
                      strong
                    />
                  </div>
                </div>
              </div>

              {gstReport.note && (
                <div className={`ib-card ${reportStyles.note}`}>
                  <strong>Note:</strong> {gstReport.note}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}

function SummaryCard({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return <MetricCard label={label} value={value} icon={label === "Invoices" || label === "Purchases" ? Receipt : IndianRupee} featured={highlight} />;
}

function GSTColumn({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle: string;
  data: GSTBlock;
}) {
  return (
    <div className={`ib-card ${reportStyles.gstColumn}`}>
      <div className={`ib-card-head ${styles.heading}`}>
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
      </div>

      <div className={reportStyles.gstValues}>
        <GSTRow
          label="Taxable Amount"
          value={formatCurrency(data.taxableAmount)}
        />

        <GSTRow
          label="CGST"
          value={formatCurrency(data.cgst)}
        />

        <GSTRow
          label="SGST"
          value={formatCurrency(data.sgst)}
        />

        <GSTRow
          label="IGST"
          value={formatCurrency(data.igst)}
        />

        <GSTRow
          label="Total GST"
          value={formatCurrency(data.totalTax)}
          strong
        />

        <GSTRow
          label="Grand Total"
          value={formatCurrency(data.grandTotal)}
          strong
        />
      </div>
    </div>
  );
}

function GSTRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className={reportStyles.gstRow} data-total={strong || undefined}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className={reportStyles.empty}>
      <FileText size={18} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}