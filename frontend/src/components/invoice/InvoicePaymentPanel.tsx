"use client";
import { useCallback, useEffect, useState } from "react";
import InvoicePaymentDialog, { InvoicePaymentHistory, type InvoicePaymentRecord } from "./InvoicePayments";
import { useInvoicePaymentRefresh } from "@/lib/invoicePaymentRefresh";
import styles from "@/app/whatsapp/whatsapp.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
const money = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amount);
export default function InvoicePaymentPanel({ invoiceId }: { invoiceId: string }) {
  const [invoice, setInvoice] = useState<InvoicePaymentRecord | null>(null);
  const [dialog, setDialog] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`${API_URL}/invoices/${invoiceId}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` }, cache: "no-store", signal });
    const data = await response.json();
    if (!response.ok || !data.invoice) throw new Error(data.message || "Customer payment details could not be loaded.");
    return data.invoice as InvoicePaymentRecord;
  }, [invoiceId]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(setInvoice).catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load invoice payments."); });
    return () => controller.abort();
  }, [load]);
  useInvoicePaymentRefresh(() => { void load().then(setInvoice).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not refresh invoice payments.")); });
  return <section className={styles.card} aria-label="Customer payments">
    <h2>Customer Payments</h2>
    {error && <p role="alert">{error}</p>}
    {!invoice ? <p>Loading customer payments…</p> : <>
      <div className={styles.metrics}><div><span>Original invoice total</span><strong>{money(invoice.grandTotal)}</strong></div><div><span>Paid Amount</span><strong>{money(invoice.paidAmount)}</strong></div><div><span>Outstanding Amount</span><strong>{money(invoice.balanceAmount)}</strong></div><div><span>Payment status</span><strong>{invoice.paymentStatus}</strong></div></div>
      {!!invoice.advanceUsed && <p>Paid amount includes {money(invoice.advanceUsed)} of previously received customer advance, applied once to this invoice.</p>}
      <button disabled={invoice.balanceAmount <= 0 || invoice.status === "CANCELLED"} onClick={() => setDialog(true)}>Record Payment</button>
      <InvoicePaymentHistory payments={invoice.payments} adjustments={invoice.settlementAdjustments} />
      {dialog && <InvoicePaymentDialog invoice={invoice} onClose={() => setDialog(false)} onRecorded={updated => { setInvoice(previous => ({ ...updated, customer: previous?.customer })); setDialog(false); setError(""); }} />}
    </>}
  </section>;
}
