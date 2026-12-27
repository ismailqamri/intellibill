"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { openInvoicePdf, PdfInvoice, PdfCompanySettings } from "@/lib/invoicePdf";
import InvoicePaymentPanel from "@/components/invoice/InvoicePaymentPanel";
import CompanyLogoMark from "@/components/CompanyLogoMark";
import styles from "../../whatsapp/whatsapp.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
type Delivery = {
    _id: string;
    status: string;
    outcome: string;
    mode: string;
    source: string;
    createdAt: string;
    filename?: string;
    pdfSha256?: string;
    messageId?: string;
    error?: {
        code: string;
        message: string;
    };
};
type Details = {
    invoice: PdfInvoice & {
        _id: string;
        customer?: {
            name?: string;
            phone?: string;
            address?: string;
            gstNumber?: string;
            whatsappNumber?: string;
        } | null;
    };
    settings: PdfCompanySettings | null;
    consent?: {
        optedIn: boolean;
        optedOutAt?: string;
        numberMatches: boolean;
        consentSource?: string;
    };
    mode: string;
    sendingEnabled: boolean;
    assignedToAccount: boolean;
    ineligibleReason?: string;
    deliveries: Delivery[];
};
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${API_URL}/whatsapp-invoice-delivery${path}`, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token") || ""}`, ...options.headers }, cache: "no-store" });
    const body = await response.json();
    if (!response.ok)
        throw new Error(body.message || "Invoice delivery request failed.");
    return body;
}
type AgentQuickStatus = {
    connected: boolean;
    status: string;
    phoneNumber: string | null;
};
async function agentRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${API_URL}/whatsapp-agent${path}`, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token") || ""}`, ...options.headers }, cache: "no-store" });
    const body = await response.json();
    if (!response.ok)
        throw new Error(body.message || "WhatsApp Agent request failed.");
    return body;
}
const money = (n?: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n || 0);
export default function InvoiceDetailsPage() {
    const { id } = useParams<{
        id: string;
    }>();
    const [data, setData] = useState<Details | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
    const [consentSource, setConsentSource] = useState(""), [confirmed, setConfirmed] = useState(false);
    const [agentStatus, setAgentStatus] = useState<AgentQuickStatus | null>(null);
    const [waMeUrl, setWaMeUrl] = useState<string | null>(null);
    const refresh = useCallback(async () => {
        const [details, statusRes, previewRes] = await Promise.all([
            request<Details>(`/invoices/${id}`),
            agentRequest<{ agent: AgentQuickStatus }>("/status").catch(() => null),
            agentRequest<{ preview: { waMeUrl: string | null } }>(`/invoices/${id}/preview?type=invoice`).catch(() => null),
        ]);
        setData(details);
        if (statusRes?.agent) setAgentStatus(statusRes.agent);
        if (previewRes?.preview) setWaMeUrl(previewRes.preview.waMeUrl);
    }, [id]);
    useEffect(() => { const c = new AbortController(); void Promise.all([
        request<Details>(`/invoices/${id}`, { signal: c.signal }),
        agentRequest<{ agent: AgentQuickStatus }>("/status", { signal: c.signal }).catch(() => null),
        agentRequest<{ preview: { waMeUrl: string | null } }>(`/invoices/${id}/preview?type=invoice`, { signal: c.signal }).catch(() => null),
    ]).then(([details, statusRes, previewRes]) => {
        if (c.signal.aborted) return;
        setData(details);
        if (statusRes?.agent) setAgentStatus(statusRes.agent);
        if (previewRes?.preview) setWaMeUrl(previewRes.preview.waMeUrl);
    }).catch((e: unknown) => { if (!c.signal.aborted)
        setError(e instanceof Error ? e.message : "Could not load invoice."); }); return () => c.abort(); }, [id]);
    const pending = !!data?.deliveries.some(d => d.outcome === "pending");
    useEffect(() => { if (!pending)
        return; let loading = false; const c = new AbortController(); const timer = setInterval(() => { if (loading)
        return; loading = true; void request<Details>(`/invoices/${id}`, { signal: c.signal }).then(setData).catch(() => { }).finally(() => { loading = false; }); }, 5000); return () => { clearInterval(timer); c.abort(); }; }, [id, pending]);
    async function action(work: () => Promise<void>) { if (busy)
        return; setBusy(true); setError(""); setNotice(""); try {
        await work();
        await refresh();
    }
    catch (e) {
        setError(e instanceof Error ? e.message : "Request failed.");
        await refresh().catch(() => { });
    }
    finally {
        setBusy(false);
    } }
    async function download(delivery: Delivery) { await action(async () => { const response = await fetch(`${API_URL}/whatsapp-invoice-delivery/invoices/${id}/deliveries/${delivery._id}/pdf`, { headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` } }); if (!response.ok)
        throw new Error("PDF is not available for this delivery attempt."); const url = URL.createObjectURL(await response.blob()); const a = document.createElement("a"); a.href = url; a.download = delivery.filename || "Invoice.pdf"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000); }); }
    if (!data)
        return <main className={styles.page}><h1>Invoice details</h1><InvoicePaymentPanel invoiceId={id} />{error ? <p role="alert">{error}</p> : <p>Loading saved invoice…</p>}<Link href="/sales">Back to sales</Link></main>;
    const optedIn = data.consent?.optedIn && data.consent.numberMatches && !data.consent.optedOutAt;
    const duplicate = data.deliveries.some(d => d.mode === data.mode && d.outcome !== "skipped");
    return <main className={styles.page}>
  <header className={styles.header}>
    <div className={styles.headerMain}>
      {data.settings?.companyName && (
        <div className={styles.companyBadge}>
          <CompanyLogoMark logoUrl={data.settings.logoUrl} companyName={data.settings.companyName} size={34} />
          <div>
            <strong>{data.settings.companyName}</strong>
            {(data.settings.gstin || data.settings.gstNumber) && (
              <span>GSTIN: {data.settings.gstin || data.settings.gstNumber}</span>
            )}
          </div>
        </div>
      )}
      <div><div className={styles.eyebrow}>SAVED GST INVOICE</div><h1>{data.invoice.invoiceNumber}</h1><p>{data.invoice.customer?.name || data.invoice.customerName || "Walk-in customer"}</p></div>
    </div>
    <Link href="/sales">Back to sales</Link>
  </header>
  {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.notice} role="status">{notice}</div>}
  <InvoicePaymentPanel invoiceId={id} />
  <section className={styles.card}><h2>Invoice items</h2>
   <div className={styles.tableWrap}><table><thead><tr><th>Item</th><th>HSN</th><th>Quantity</th><th>Rate</th><th>Amount</th></tr></thead><tbody>{data.invoice.items?.map((item, index) => <tr key={index}><td>{item.productName}</td><td>{item.hsnCode}</td><td>{item.quantity}</td><td>{money(item.rate)}</td><td>{money(item.amount)}</td></tr>)}</tbody></table></div>
   <button disabled={!data.settings || busy} onClick={async () => { try {
        if (data.settings)
            await openInvoicePdf(data.invoice, data.settings);
    }
    catch (e) {
        setError(e instanceof Error ? e.message : "PDF failed.");
    } }}>Open GST invoice PDF</button>
  </section>
  <section className={styles.card}><div className={styles.sectionTitle}><h2>Direct WhatsApp Agent (₹0 API Cost)</h2><span className={styles.badge}>{agentStatus?.connected ? `Connected (+${agentStatus.phoneNumber || ""})` : "Not connected"}</span></div>
   <p>Send the actual generated GST Invoice PDF or a payment reminder directly from your linked WhatsApp device—no Meta Cloud API charges.</p>
   <div className={styles.formFooter}>
    <button disabled={busy || !agentStatus?.connected} onClick={() => {
        const alreadySentByAgent = data.deliveries.some(d => d.mode === "agent" && d.outcome === "accepted");
        if (alreadySentByAgent && !window.confirm(`Resend GST Invoice PDF ${data.invoice.invoiceNumber} via WhatsApp Agent?`)) return;
        void action(async () => {
            const res = await agentRequest<{ message: string }>(`/invoices/${id}/send-invoice`, { method: "POST", body: JSON.stringify({ allowResend: alreadySentByAgent }) });
            setNotice(res.message);
        });
    }}>{busy ? "Sending…" : "Send GST PDF via Agent"}</button>
    {(data.invoice.balanceAmount || 0) > 0 && data.invoice.paymentStatus !== "PAID" && <button className={styles.subtle} disabled={busy || !agentStatus?.connected} onClick={() => {
        if (!window.confirm(`Send payment reminder for ${data.invoice.invoiceNumber} via WhatsApp Agent?`)) return;
        void action(async () => {
            const res = await agentRequest<{ message: string }>(`/invoices/${id}/send-reminder`, { method: "POST", body: JSON.stringify({ ignoreBusinessHours: true }) });
            setNotice(res.message);
        });
    }}>Send Reminder via Agent</button>}
    {waMeUrl && <a href={waMeUrl} target="_blank" rel="noreferrer" className={styles.badge}>Open in WhatsApp (wa.me fallback)</a>}
    {!agentStatus?.connected && <Link href="/whatsapp-agent">Connect WhatsApp QR →</Link>}
   </div>
  </section>
  <section className={styles.card}><div className={styles.sectionTitle}><h2>WhatsApp Invoice Delivery</h2><span className={styles.badge}>{data.mode}</span></div>
   <p>This is separate from payment reminders. Invoice PDFs can be delivered even when paid in full. Dry runs generate the actual PDF locally and never upload or send it to Meta.</p>
   <p>Customer WhatsApp: <strong>{data.invoice.customer?.whatsappNumber || "Not set — update the linked customer"}</strong></p>
   {optedIn ? <><p>Invoice-delivery consent recorded: {data.consent?.consentSource}</p><button className={styles.subtle} disabled={busy} onClick={() => void action(async () => { await request(`/invoices/${id}/consent`, { method: "PUT", body: JSON.stringify({ optedIn: false }) }); setNotice("Invoice PDF delivery opted out."); })}>Record invoice-delivery opt-out</button></> : <div className={styles.consent}>
    <label className={styles.checkbox}><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> Customer explicitly agreed to receive invoice PDFs on WhatsApp</label>
    <input aria-label="Invoice delivery consent source and date" maxLength={300} placeholder="Consent source and date" value={consentSource} onChange={e => setConsentSource(e.target.value)}/>
    <button disabled={busy || !confirmed || !consentSource.trim() || !data.invoice.customer?.whatsappNumber} onClick={() => void action(async () => { await request(`/invoices/${id}/consent`, { method: "PUT", body: JSON.stringify({ optedIn: true, consentSource }) }); setConfirmed(false); setConsentSource(""); setNotice("Invoice PDF consent recorded. Future eligible invoices queue automatically; use Send via WhatsApp for this saved invoice."); })}>Record invoice PDF consent</button>
   </div>}
   {data.ineligibleReason && <p className={styles.reason}>{data.ineligibleReason.replaceAll("_", " ").toLowerCase()}</p>}
   {duplicate && <p className={styles.muted}>A delivery is already reserved for this invoice in this mode. Repeat sends are blocked, including after a timeout or failure.</p>}
   <div className={styles.formFooter}><button disabled={busy || !!data.ineligibleReason || duplicate || (data.mode !== "dry-run" && (!data.sendingEnabled || !data.assignedToAccount))} onClick={() => {
            if (data.mode !== "dry-run" && !window.confirm(`Send the actual invoice PDF to ${data.invoice.customer?.whatsappNumber} via WhatsApp?`))
                return;
            void action(async () => { const result = await request<{
                message: string;
            }>(`/invoices/${id}/send`, { method: "POST", body: "{}" }); setNotice(result.message); });
        }}>{busy ? "Processing…" : "Send via WhatsApp"}{data.mode === "dry-run" ? " (dry run)" : ""}</button><button disabled={busy} onClick={() => void action(async () => { })}>Refresh delivery status</button></div>
  </section>
  <section className={styles.card}><h2>Invoice delivery history</h2><p className={styles.muted}>Accepted is not delivered. Sent/delivered/read/failed updates require signed Meta webhooks. Pending work refreshes automatically.</p>
   {!data.deliveries.length ? <p>No invoice delivery attempts.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Attempt</th><th>Outcome / status</th><th>Document</th><th>Details</th></tr></thead><tbody>{data.deliveries.map(d => <tr key={d._id}><td>{d.source} · {d.mode}<span>{new Date(d.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span></td><td>{d.outcome === "simulated" ? "Dry run — not sent" : `${d.outcome} / ${d.status}`}</td><td>{d.pdfSha256 ? <button className={styles.subtle} disabled={busy} onClick={() => void download(d)}>Download generated PDF</button> : "Not generated"}</td><td>{d.error && <small className={styles.reason}>{d.error.code}: {d.error.message}</small>}{d.messageId && <small>{d.messageId}</small>}</td></tr>)}</tbody></table></div>}
  </section>
 </main>;
}
