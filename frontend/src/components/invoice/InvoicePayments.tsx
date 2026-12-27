"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { publishInvoicePayment } from "@/lib/invoicePaymentRefresh";
import { purchaseSettlementPreview as invoiceSettlementPreview } from "@/lib/purchaseSettlementPreview";
import styles from "@/components/purchases/purchase-payments.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
export type InvoicePayment = { _id?: string; amount: number; method: string; paidAt?: string; reference?: string };
export type InvoiceSettlementAdjustment = {
  _id?: string; originalBalance: number; actualPayment: number; adjustmentAmount: number;
  reasonCategory: string; reason: string; date: string; user: string; confirmedAt: string; requestId: string;
};
export type InvoicePaymentRecord = {
  _id: string; invoiceNumber: string; grandTotal: number; paidAmount: number; balanceAmount: number;
  paymentStatus: string; status?: string; advanceUsed?: number; customer?: { name?: string } | null; customerName?: string; payments?: InvoicePayment[]; settlementAdjustments?: InvoiceSettlementAdjustment[];
};
type PaymentInput = {
  amount: string; method: string; paidAt: string; reference: string; requestId: string;
  mode: "payment" | "settlement"; reasonCategory: string; reason: string; confirmed: boolean; expectedBalance?: number;
};
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value);
const methodLabels: Record<string, string> = { cash: "Cash", upi: "UPI", bank: "Bank Transfer", cheque: "Cheque", card: "Card" };
const reasons = ["Customer settlement discount", "Sales rate difference", "Other approved adjustment"];
function today() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; }
function date(value?: string) { return value ? new Date(value).toLocaleDateString("en-IN", { timeZone: "UTC" }) : "—"; }
export function InvoicePaymentHistory({ payments = [], adjustments = [] }: { payments?: InvoicePayment[]; adjustments?: InvoiceSettlementAdjustment[] }) {
  return <>
    <section className={styles.history}><h3>Customer Payment History</h3>{!payments.length ? <p>No payments recorded.</p> : <div className="purchases-table-wrap"><table className="purchases-items-table"><thead><tr><th>Date</th><th>Amount received</th><th>Method</th><th>Reference</th></tr></thead><tbody>{payments.map((p, index) => <tr key={p._id || index}><td>{date(p.paidAt)}</td><td>{money(p.amount)}</td><td>{methodLabels[p.method] || p.method}</td><td>{p.reference || "—"}</td></tr>)}</tbody></table></div>}</section>
    {!!adjustments.length && <section className={styles.history}><h3>Settlement Audit Trail</h3><p>Adjustments reduce the receivable and do not move cash or change the original invoice amount.</p><div className="purchases-table-wrap"><table className="purchases-items-table"><thead><tr><th>Date</th><th>Original balance</th><th>Amount received</th><th>Non-cash adjustment</th><th>Reason</th><th>Approved by</th></tr></thead><tbody>{adjustments.map((adjustment, index) => <tr key={adjustment._id || index}>
      <td>{date(adjustment.date)}</td><td>{money(adjustment.originalBalance)}</td><td>{money(adjustment.actualPayment)}</td><td>{money(adjustment.adjustmentAmount)}</td>
      <td>{adjustment.reasonCategory}{adjustment.reason !== adjustment.reasonCategory && <p>{adjustment.reason}</p>}<details><summary>Audit details</summary><p>Request: {adjustment.requestId}</p><p>Confirmed: {new Date(adjustment.confirmedAt).toLocaleString("en-IN")}</p></details></td><td>{adjustment.user}</td>
    </tr>)}</tbody></table></div></section>}
  </>;
}
export default function InvoicePaymentDialog({ invoice, onClose, onRecorded }: { invoice: InvoicePaymentRecord; onClose: () => void; onRecorded: (bill: InvoicePaymentRecord) => void }) {
  const [bill, setBill] = useState(invoice);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [input, setInput] = useState<PaymentInput>({ amount: "", method: "cash", paidAt: today(), reference: "", requestId: "", mode: "payment", reasonCategory: "", reason: "", confirmed: false });
  const lock = useRef(false);
  const storageKey = useRef("");
  const loadBill = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`${API_URL}/invoices/${invoice._id}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }, cache: "no-store", signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Could not load invoice.");
    return data.invoice as InvoicePaymentRecord;
  }, [invoice._id]);
  useEffect(() => {
    const controller = new AbortController();
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      storageKey.current = `invoice-payment:${user._id || user.id || "current"}:${invoice._id}`;
      const stored = sessionStorage.getItem(storageKey.current);
      if (stored) { setInput(previous => ({ ...previous, ...JSON.parse(stored) })); setPending(true); }
    } catch { /* In-memory retries remain available when storage is disabled. */ }
    void loadBill(controller.signal)
      .then(data => { if (!controller.signal.aborted) { setBill(data); setReady(true); } })
      .catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load invoice."); });
    return () => controller.abort();
  }, [invoice._id, loadBill]);
  const fullSettlement = input.mode === "settlement";
  const previewBalance = pending && input.expectedBalance !== undefined ? input.expectedBalance : bill.balanceAmount;
  const preview = invoiceSettlementPreview(previewBalance, input.amount);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !ready) return;
    if (!pending && !preview) { setError("Enter a positive amount within the outstanding balance, with at most two decimal places."); return; }
    if (fullSettlement && (!input.confirmed || !input.reasonCategory || (input.reasonCategory === "Other approved adjustment" && input.reason.trim().length < 3))) { setError("Choose a reason and explicitly confirm the payment and adjustment."); return; }
    const savedInput = { ...input, requestId: input.requestId || crypto.randomUUID(), expectedBalance: pending ? input.expectedBalance : bill.balanceAmount };
    const payload = {
      amount: savedInput.amount, method: savedInput.method, paidAt: savedInput.paidAt,
      reference: savedInput.reference, requestId: savedInput.requestId,
      ...(fullSettlement ? { settlement: { confirmed: savedInput.confirmed, expectedBalance: savedInput.expectedBalance, reasonCategory: savedInput.reasonCategory, reason: savedInput.reason } } : {}),
    };
    lock.current = true; setSaving(true); setError(""); setInput(savedInput); setPending(true);
    try { sessionStorage.setItem(storageKey.current, JSON.stringify(savedInput)); } catch { /* Retry uses the same in-memory request ID. */ }
    try {
      const response = await fetch(`${API_URL}/invoices/${bill._id}/payment`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          setPending(false); setInput(previous => ({ ...previous, requestId: "", confirmed: false, expectedBalance: undefined }));
          try { sessionStorage.removeItem(storageKey.current); } catch {}
          await loadBill().then(setBill).catch(() => {});
        }
        throw new Error(data.message || "Could not record payment. Retry with the same details.");
      }
      try { sessionStorage.removeItem(storageKey.current); } catch {}
      publishInvoicePayment();
      onRecorded(data.invoice);
    } catch (e) { setError(e instanceof Error ? e.message : "Payment result is uncertain. Retry to confirm without recording it twice."); }
    finally { lock.current = false; setSaving(false); }
  }
  function change<K extends keyof PaymentInput>(key: K, value: PaymentInput[K]) {
    setInput(previous => ({ ...previous, [key]: value, ...(key === "confirmed" ? {} : { confirmed: false }) }));
  }
  return <div className="purchases-modal-backdrop"><div className="purchases-view-modal" role="dialog" aria-modal="true" aria-labelledby="invoice-payment-title">
    <div className="purchases-modal-header"><div><h2 id="invoice-payment-title">Record Customer Payment · {bill.invoiceNumber}</h2><p>Outstanding: {money(bill.balanceAmount)}</p></div><button type="button" aria-label="Close payment dialog" className="purchases-close-btn" disabled={saving} onClick={onClose}>×</button></div>
    <div className="purchases-view-body">
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!ready && !error && <p role="status">Loading bill…</p>}
      {pending && <p role="status">A submission is awaiting confirmation. Retry these same details to confirm it safely.</p>}
      {((bill.balanceAmount > 0 && bill.status !== "CANCELLED") || pending) && <form onSubmit={submit} className={styles.form}>
        <fieldset disabled={saving || pending || !ready}><legend>Payment details</legend>
          <div className={`${styles.modeOptions} ${styles.fullWidth}`} role="radiogroup" aria-label="Payment option">
            <label className={styles.modeOption} data-selected={!fullSettlement}>
              <input type="radio" name="invoicePaymentMode" value="payment" checked={!fullSettlement} onChange={() => change("mode", "payment")} />
              <span><strong>Normal Payment</strong><small>Record a partial or full payment. Any remaining balance stays outstanding.</small></span>
            </label>
            <label className={styles.modeOption} data-selected={fullSettlement}>
              <input type="radio" name="invoicePaymentMode" value="settlement" checked={fullSettlement} onChange={() => change("mode", "settlement")} />
              <span><strong>Full and Final Settlement</strong><small>Receive the agreed amount and close the remaining balance with an approved non-cash adjustment.</small></span>
            </label>
          </div>
          <label>{fullSettlement ? "Agreed settlement amount (actual payment)" : "Payment amount"}<input autoFocus type="number" min="0.01" step="0.01" max={pending ? undefined : bill.balanceAmount} required value={input.amount} onChange={e => change("amount", e.target.value)} /></label>
          <label>Payment date<input type="date" required value={input.paidAt} onInput={e => change("paidAt", e.currentTarget.value)} onChange={e => change("paidAt", e.target.value)} /></label>
          <label>Payment method<select value={input.method} onChange={e => change("method", e.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank Transfer</option><option value="cheque">Cheque</option><option value="card">Card</option></select></label>
          <label>Transaction reference (optional)<input maxLength={200} value={input.reference} onChange={e => change("reference", e.target.value)} /></label>
          {fullSettlement && <>
            <label>Adjustment reason<select required value={input.reasonCategory} onChange={e => change("reasonCategory", e.target.value)}><option value="">Choose a reason</option>{reasons.map(reason => <option key={reason}>{reason}</option>)}</select></label>
            <label>Reason details {input.reasonCategory === "Other approved adjustment" ? "(required)" : "(optional)"}<input maxLength={500} minLength={input.reasonCategory === "Other approved adjustment" ? 3 : undefined} required={input.reasonCategory === "Other approved adjustment"} value={input.reason} onChange={e => change("reason", e.target.value)} /></label>
            <div className={`${styles.preview} ${styles.fullWidth}`} role="status"><div><span>Original outstanding</span><strong>{money(previewBalance)}</strong></div><div><span>Actual payment</span><strong>{preview ? money(preview.payment) : "—"}</strong></div><div><span>Settlement adjustment · non-cash</span><strong>{preview ? money(preview.adjustment) : "—"}</strong></div><div><span>Final outstanding balance</span><strong>{preview ? money(preview.balance) : "—"}</strong></div><div><span>Status after confirmation</span><strong>{preview ? "Settled" : "—"}</strong></div><p>The original GST invoice remains {money(bill.grandTotal)}. The adjustment does not move money or count as a payment.</p></div>
            <label className={`${styles.checkline} ${styles.fullWidth}`}><input type="checkbox" required checked={input.confirmed} onChange={e => change("confirmed", e.target.checked)} />I confirm the actual payment {preview ? money(preview.payment) : "shown above"} was received and approve the {preview ? money(preview.adjustment) : "shown"} non-cash adjustment as full and final settlement.</label>
          </>}
        </fieldset>
        <button type="submit" className="purchases-save-btn" disabled={saving || !ready}>{saving ? "Recording…" : pending ? "Retry payment confirmation" : fullSettlement ? "Confirm Settlement" : "Record Payment"}</button>
      </form>}
      {ready && bill.status === "CANCELLED" && <p>This invoice is cancelled. Payments are unavailable.</p>}
      {ready && bill.balanceAmount === 0 && !pending && <p>This bill is fully settled.</p>}
      <InvoicePaymentHistory payments={bill.payments} adjustments={bill.settlementAdjustments} />
    </div>
  </div></div>;
}
