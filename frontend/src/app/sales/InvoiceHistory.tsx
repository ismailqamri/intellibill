"use client";

import { CalendarClock, FileText, IndianRupee, Plus, Wallet } from "lucide-react";
import directory from "@/components/directory.module.css";
import { FinanceCell, MetricCard, PaymentBadge } from "@/components/FinancialDisplay";
import financial from "@/components/financial.module.css";
import DateField from "@/components/DateField";
import RowActionMenu from "@/components/RowActionMenu";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createInvoicePdf } from "@/lib/invoicePdf";
import { canReceivePayment, customerName, filterInvoices, summarizeCreditBills, summarizeInvoices, type HistoryInvoice, type HistoryFilters } from "@/lib/salesHistory";
import InvoicePaymentDialog, { type InvoicePaymentRecord } from "@/components/invoice/InvoicePayments";
import { useInvoicePaymentRefresh } from "@/lib/invoicePaymentRefresh";
import styles from "./sales-history.module.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
const PAGE_SIZE = 20;
const emptyFilters: HistoryFilters = { search: "", from: "", to: "", status: "" };
const money = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amount);
const date = (value?: string) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleDateString("en-IN") : "—";

export default function InvoiceHistory({ credit = false }: { credit?: boolean }) {
  const defaults = credit ? { ...emptyFilters, status: "OUTSTANDING" } : emptyFilters;
  const router = useRouter();
  const [paymentInvoice, setPaymentInvoice] = useState<InvoicePaymentRecord | null>(null);
  const [notice, setNotice] = useState("");
  const [invoices, setInvoices] = useState<HistoryInvoice[]>([]);
  const [filters, setFilters] = useState(defaults);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<string | null>(null);
  const request = useCallback(async (path: string, signal?: AbortSignal) => {
    const token = localStorage.getItem("token");
    if (!token) { router.replace("/login"); throw new Error("Please sign in to view invoices."); }
    const response = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    const body = await response.json();
    if (response.status === 401) router.replace("/login");
    if (!response.ok) throw new Error(body.message || "Could not load invoices.");
    return body;
  }, [router]);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try { const body = await request("/invoices", signal); if (!signal?.aborted) setInvoices(body.invoices || []); }
    catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : "Could not load invoices."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [request]);
  useEffect(() => {
    const controller = new AbortController();
    void request("/invoices", controller.signal)
      .then(body => { if (!controller.signal.aborted) setInvoices(body.invoices || []); })
      .catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load invoices."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request]);
  useInvoicePaymentRefresh(() => { void load(); });
  function paymentRecorded(invoice: InvoicePaymentRecord) {
    setInvoices(previous => previous.map(item => item._id === invoice._id ? { ...item, ...invoice, customer: item.customer } : item));
    setPaymentInvoice(null);
    setNotice(invoice.paymentStatus === "SETTLED" ? "Customer settlement recorded. The payment and non-cash adjustment are separate." : "Customer payment received successfully.");
  }
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const filtered = useMemo(() => filterInvoices(invoices, filters, credit), [invoices, filters, credit]);
  const cards = useMemo(() => {
    if (credit) {
      const summary = summarizeCreditBills(filtered);
      return [
        { label: "Total Credit Bills", value: String(summary.count), icon: FileText },
        { label: "Total Outstanding Amount", value: money(summary.outstanding), icon: IndianRupee },
        { label: "Overdue Amount", value: money(summary.overdue), icon: CalendarClock },
      ];
    }
    const summary = summarizeInvoices(filtered);
    return [
      { label: "Total Sales", value: money(summary.sales), icon: IndianRupee },
      { label: "Total Invoices", value: String(summary.count), icon: FileText },
      { label: "Paid Amount", value: money(summary.paid), icon: Wallet },
      { label: "Pending Amount", value: money(summary.pending), icon: CalendarClock },
    ];
  }, [filtered, credit]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  function changeFilter(key: keyof HistoryFilters, value: string) { setFilters(previous => ({ ...previous, [key]: value })); setPage(1); }
  async function download(id: string) {
    setDownloading(id); setError("");
    try {
      const [invoiceData, settingsData] = await Promise.all([request(`/invoices/${id}`), request("/settings")]);
      if (!settingsData.settings) throw new Error("Company settings are required to download an invoice.");
      const { blob, filename } = await createInvoicePdf(invoiceData.invoice, settingsData.settings);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not download invoice PDF."); }
    finally { setDownloading(null); }
  }
  const historyTitle = credit ? "Credit Bill History" : "Invoice History";
  const emptyMessage = error ? "Invoices could not be loaded. Please retry."
    : credit && !invoices.length ? "No credit bills yet."
      : invoices.length ? "No invoices match these filters." : "No invoices yet. Create your first invoice to get started.";

  return (
    <main className={directory.page}>
      <header className="ib-hero">
        <div>
          <div className="ib-hello">{credit ? "CUSTOMER RECEIVABLES" : "SALES MANAGEMENT"}</div>
          <h1>{credit ? "Credit Bills" : "Sales History"}</h1>
          <p>{credit ? "Track outstanding balances and record customer payments." : "Browse invoices, track payments, and download GST invoices."}</p>
        </div>
        <div className={financial.controls}>
          <Link className="ib-btn-primary" href="/sales/new">
            <Plus size={16} aria-hidden="true" />
            New Invoice
          </Link>
        </div>
      </header>

      {notice && <p className={financial.notice} data-tone="success" role="status">{notice}</p>}
      {error && (
        <div className={financial.notice} data-tone="error" role="alert">
          <div className={financial.controls}>
            {error}
            <button type="button" className={financial.button} onClick={() => void load()}>Retry loading invoices</button>
          </div>
        </div>
      )}

      <section className={`ib-kpis ${directory.stats} ${credit ? financial.three : ""}`}
        aria-label={credit ? "Credit summary" : "Sales summary"} aria-busy={loading}>
        {cards.map(({ label, value, icon }) => (
          <MetricCard key={label} label={label} value={loading ? "—" : value} icon={icon} />
        ))}
      </section>

      <section className={`ib-card ${directory.directory}`} aria-labelledby="invoice-history">
        <div className={`ib-card-head ${directory.directoryHeading}`}>
          <div>
            <h2 id="invoice-history">{historyTitle}</h2>
            {!loading && (
              <p role="status">
                {filtered.length} {filtered.length === 1 ? "invoice" : "invoices"} · Summary reflects current filters
              </p>
            )}
          </div>
        </div>

        <div className={`${financial.filters} ${styles.filters}`}>
          <label className={styles.search}>
            Search invoices
            <input type="search" placeholder="Invoice number or customer name" value={filters.search}
              onChange={e => changeFilter("search", e.target.value)} />
          </label>
          <label>
            From date
            <DateField label="from" value={filters.from} max={filters.to || undefined} onChange={value => changeFilter("from", value)} />
          </label>
          <label>
            To date
            <DateField label="to" value={filters.to} min={filters.from || undefined} onChange={value => changeFilter("to", value)} />
          </label>
          <label>
            Payment status
            <select value={filters.status} onChange={e => changeFilter("status", e.target.value)}>
              {credit && <option value="OUTSTANDING">Outstanding</option>}
              <option value="">All statuses</option>
              <option value="PAID">Paid</option>
              <option value="PARTIAL">Partial</option>
              <option value="PENDING">Pending</option>
              <option value="SETTLED">Settled</option>
            </select>
          </label>
          <button type="button" className={financial.button}
            onClick={() => { setFilters(defaults); setPage(1); }}>Clear filters</button>
        </div>

        {invalidRange && <p className={financial.notice} data-tone="error" role="alert">From date must be on or before To date.</p>}

        {loading ? (
          <div className={directory.empty} role="status">Loading invoices…</div>
        ) : !visible.length ? (
          <div className={directory.empty}>
            <span className="ib-kpi-icon"><FileText size={16} aria-hidden="true" /></span>
            <p>{emptyMessage}</p>
          </div>
        ) : (
          <div className={directory.tableWrap}>
            <table className={`${directory.table} ${financial.table}`} role="table" aria-labelledby="invoice-history">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Invoice number</th>
                  <th scope="col" role="columnheader" className={financial.counterparty}>Customer</th>
                  <th scope="col" role="columnheader">Invoice date</th>
                  <th scope="col" role="columnheader">Due date</th>
                  <th scope="col" role="columnheader" className={directory.number}>Total amount</th>
                  <th scope="col" role="columnheader" className={directory.number}>{credit ? "Outstanding balance" : "Balance"}</th>
                  <th scope="col" role="columnheader" className={financial.paymentStatus}>Payment status</th>
                  <th scope="col" role="columnheader" className={directory.actions}>Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {visible.map(invoice => (
                  <tr key={invoice._id} role="row">
                    <FinanceCell className={directory.identity}>
                      <strong><Link className={financial.recordLink} href={`/invoices/${invoice._id}`}>{invoice.invoiceNumber || "—"}</Link></strong>
                    </FinanceCell>
                    <FinanceCell label="Customer" className={financial.fullCell}>{customerName(invoice)}</FinanceCell>
                    <FinanceCell label="Invoice date">{date(invoice.invoiceDate || invoice.createdAt)}</FinanceCell>
                    <FinanceCell label="Due date">{date(invoice.dueDate)}</FinanceCell>
                    <FinanceCell label="Total amount" numeric>{money(invoice.grandTotal || 0)}</FinanceCell>
                    <FinanceCell label={credit ? "Outstanding balance" : "Balance"} numeric>
                      <strong className={canReceivePayment(invoice) ? directory.outstanding : undefined}>
                        {invoice.balanceAmount == null ? "—" : money(invoice.balanceAmount)}
                      </strong>
                    </FinanceCell>
                    <FinanceCell label="Payment status">
                      <PaymentBadge status={invoice.paymentStatus} />
                    </FinanceCell>
                    <FinanceCell className={directory.actions}>
                      <RowActionMenu
                        label={`Actions for invoice ${invoice.invoiceNumber || invoice._id}`}
                        busyLabel={downloading === invoice._id ? "Downloading PDF" : undefined}
                        actions={[
                          { label: "View Details", href: `/invoices/${invoice._id}` },
                          {
                            label: downloading === invoice._id ? "Downloading…" : "Download PDF",
                            disabled: downloading !== null,
                            onSelect: () => void download(invoice._id),
                          },
                          canReceivePayment(invoice) && {
                            label: "Record Payment",
                            onSelect: () => setPaymentInvoice({
                              ...invoice,
                              invoiceNumber: invoice.invoiceNumber || "",
                              grandTotal: invoice.grandTotal || 0,
                              paidAmount: invoice.paidAmount || 0,
                              balanceAmount: invoice.balanceAmount || 0,
                              paymentStatus: invoice.paymentStatus || "PENDING",
                            }),
                          },
                        ]}
                      />
                    </FinanceCell>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <nav className={`${financial.controls} ${styles.pagination}`} aria-label="Invoice pagination">
            <span>Page {currentPage} of {pages}</span>
            <button type="button" className={financial.button} disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}>Previous</button>
            <button type="button" className={financial.button} disabled={currentPage === pages}
              onClick={() => setPage(currentPage + 1)}>Next</button>
          </nav>
        )}
      </section>

      {paymentInvoice && <InvoicePaymentDialog invoice={paymentInvoice} onClose={() => setPaymentInvoice(null)} onRecorded={paymentRecorded} />}
    </main>
  );
}
