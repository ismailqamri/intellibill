"use client";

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
      return [["Total Credit Bills", String(summary.count)], ["Total Outstanding Amount", money(summary.outstanding)], ["Overdue Amount", money(summary.overdue)]];
    }
    const summary = summarizeInvoices(filtered);
    return [["Total Sales", money(summary.sales)], ["Total Invoices", String(summary.count)], ["Paid Amount", money(summary.paid)], ["Pending Amount", money(summary.pending)]];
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
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><h1>{credit ? "Credit Bills" : "Sales History"}</h1><p>{credit ? "Track outstanding balances and record customer payments." : "Browse invoices, track payments and download GST invoices."}</p></div>
      <Link className={styles.primary} href="/sales/new">+ New Invoice</Link>
    </header>
    {notice && <p role="status">{notice}</p>}
    {error && <div className={styles.error} role="alert">{error} <button onClick={() => void load()}>Retry loading invoices</button></div>}
    <section className={styles.summary} aria-label={credit ? "Credit summary" : "Sales summary"} data-credit={credit} aria-busy={loading}>
      {cards.map(([label, value]) => <div className={styles.card} key={label}><span>{label}</span><strong>{loading ? "—" : value}</strong></div>)}
    </section>
    <section className={styles.panel} aria-label="Invoice history">
      <div className={styles.filters}>
        <label className={styles.search}>Search invoices<input type="search" placeholder="Invoice number or customer name" value={filters.search} onChange={e => changeFilter("search", e.target.value)} /></label>
        <label>From date<DateField label="from" value={filters.from} max={filters.to || undefined} onChange={value => changeFilter("from", value)} /></label>
        <label>To date<DateField label="to" value={filters.to} min={filters.from || undefined} onChange={value => changeFilter("to", value)} /></label>
        <label>Payment status<select value={filters.status} onChange={e => changeFilter("status", e.target.value)}>{credit && <option value="OUTSTANDING">Outstanding</option>}<option value="">All statuses</option><option value="PAID">Paid</option><option value="PARTIAL">Partial</option><option value="PENDING">Pending</option><option value="SETTLED">Settled</option></select></label>
        <button onClick={() => { setFilters(defaults); setPage(1); }}>Clear filters</button>
      </div>
      {invalidRange && <p className={styles.error} role="alert">From date must be on or before To date.</p>}
      <p className={styles.caption} role="status">{loading ? "Loading invoices…" : `${filtered.length} invoices · Summary reflects current filters`}</p>
      <div className={styles.tableWrap}>
        <table><caption className={styles.srOnly}>{credit ? "Credit bills" : "Sales invoices"}</caption><thead><tr><th scope="col">Invoice number</th><th scope="col">Customer</th><th scope="col">Invoice date</th><th scope="col">Due date</th><th scope="col">Total amount</th><th scope="col">Payment status</th><th scope="col">Actions</th></tr></thead>
          <tbody>{loading ? <tr><td colSpan={7}>Loading invoices…</td></tr> : !visible.length ? <tr><td colSpan={7}>{error ? "Invoices could not be loaded. Please retry." : credit && !invoices.length ? "No credit bills yet." : invoices.length ? "No invoices match these filters." : "No invoices yet. Create your first invoice to get started."}</td></tr> : visible.map(invoice => <tr key={invoice._id}>
            <td><Link href={`/invoices/${invoice._id}`}>{invoice.invoiceNumber || "—"}</Link></td><td>{customerName(invoice)}</td><td>{date(invoice.invoiceDate || invoice.createdAt)}</td><td>{date(invoice.dueDate)}</td><td>{money(invoice.grandTotal || 0)}</td><td><span className={styles.badge} data-status={invoice.paymentStatus}>{invoice.paymentStatus || "—"}</span>
              {canReceivePayment(invoice) && <small className={styles.balance}>Balance {money(invoice.balanceAmount ?? 0)}</small>}
            </td>
            <td>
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
            </td>
          </tr>)}</tbody></table>
      </div>
      {!loading && filtered.length > 0 && <nav className={styles.pagination} aria-label="Invoice pagination"><span>Page {currentPage} of {pages}</span><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button><button disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next</button></nav>}
    </section>
    {paymentInvoice && <InvoicePaymentDialog invoice={paymentInvoice} onClose={() => setPaymentInvoice(null)} onRecorded={paymentRecorded} />}
  </main>;
}
