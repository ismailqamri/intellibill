"use client";
import { useCallback, useEffect, useState } from "react";
import { Bell, RefreshCw, Send, ShieldCheck } from "lucide-react";
import styles from "./whatsapp.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
type Connection = {
    lastConnectionCheck?: {
        status: string;
        checkedAt: string;
        code?: string;
        message: string;
    } | null;
    mode: string;
    configured: boolean;
    sendingEnabled: boolean;
    schedulerEnabled: boolean;
    assignedToAccount: boolean;
    connectionStatus: string;
    missing: string[];
    note: string;
    templateName: string;
    templateLanguage: string;
};
type Settings = {
    businessName: string;
    weeklyEnabled: boolean;
    timezone: string;
    weekday: number;
    reminderTime: string;
    businessStart: string;
    businessEnd: string;
};
type Invoice = {
    _id: string;
    invoiceNumber: string;
    customerName?: string;
    customer?: {
        _id: string;
        name: string;
        whatsappNumber?: string;
    };
    balanceAmount: number;
    dueDate?: string;
    ineligibleReason?: string | null;
    consent?: {
        optedIn: boolean;
        numberMatches: boolean;
        consentSource: string;
        optedOutAt?: string;
    } | null;
};
type Reminder = {
    _id: string;
    invoiceNumber: string;
    recipient: string;
    outstandingAmount: number;
    status: string;
    outcome: string;
    source: string;
    mode: string;
    messageId?: string;
    error?: {
        code: string;
        message: string;
    };
    createdAt: string;
};
const defaults: Settings = { businessName: "", weeklyEnabled: false, timezone: "Asia/Kolkata", weekday: 6, reminderTime: "10:00", businessStart: "09:00", businessEnd: "18:00" };
const currency = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value);
const date = (value?: string) => value ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(value)) : "Not specified";
const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${API_URL}/whatsapp${path}`, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token") || ""}`, ...options.headers }, cache: "no-store" });
    const body = await response.json();
    if (!response.ok)
        throw new Error(body.message || "Could not complete reminder request.");
    return body;
}
async function fetchSnapshot(invoicePage: number, historyPage: number, signal?: AbortSignal) {
    const [connection, settings, invoices, history] = await Promise.all([
        api<Connection>("/status", { signal }), api<{
            settings: Settings;
        }>("/settings", { signal }),
        api<{
            invoices: Invoice[];
            total: number;
        }>(`/invoices?page=${invoicePage}`, { signal }),
        api<{
            reminders: Reminder[];
            total: number;
        }>(`/history?page=${historyPage}`, { signal }),
    ]);
    return { connection, settings: settings.settings, invoices: invoices.invoices, invoiceTotal: invoices.total, reminders: history.reminders, historyTotal: history.total };
}
export default function WhatsAppPage() {
    const [connection, setConnection] = useState<Connection | null>(null);
    const [settings, setSettings] = useState<Settings>(defaults);
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [reminders, setReminders] = useState<Reminder[]>([]);
    const [invoicePage, setInvoicePage] = useState(1);
    const [historyPage, setHistoryPage] = useState(1);
    const [invoiceTotal, setInvoiceTotal] = useState(0);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [consentSources, setConsentSources] = useState<Record<string, string>>({});
    const [consentConfirmed, setConsentConfirmed] = useState<Record<string, boolean>>({});
    const applySnapshot = useCallback((data: Awaited<ReturnType<typeof fetchSnapshot>>) => {
        setConnection(data.connection);
        setSettings(data.settings);
        setInvoices(data.invoices);
        setInvoiceTotal(data.invoiceTotal);
        setReminders(data.reminders);
        setHistoryTotal(data.historyTotal);
    }, []);
    const load = useCallback(async () => applySnapshot(await fetchSnapshot(invoicePage, historyPage)), [invoicePage, historyPage, applySnapshot]);
    useEffect(() => {
        const controller = new AbortController();
        void fetchSnapshot(invoicePage, historyPage, controller.signal).then(data => { if (!controller.signal.aborted)
            applySnapshot(data); }).catch((e: unknown) => { if (!controller.signal.aborted)
            setError(e instanceof Error ? e.message : "Could not load reminders."); }).finally(() => { if (!controller.signal.aborted)
            setLoading(false); });
        return () => controller.abort();
    }, [invoicePage, historyPage, applySnapshot]);
    async function action(key: string, work: () => Promise<void>) {
        if (busy)
            return;
        setBusy(key);
        setError("");
        setNotice("");
        try {
            await work();
            await load();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : "Request failed.");
            await load().catch(() => { });
        }
        finally {
            setBusy("");
        }
    }
    async function consent(invoice: Invoice, optedIn: boolean) {
        const customerId = invoice.customer?._id;
        if (!customerId)
            return;
        if (optedIn && (!consentConfirmed[customerId] || !consentSources[customerId]?.trim())) {
            setError("Confirm that the customer explicitly agreed, and record where and when consent was obtained.");
            return;
        }
        await action(`consent-${customerId}`, async () => {
            await api(`/customers/${customerId}/consent`, { method: "PUT", body: JSON.stringify({ optedIn, consentSource: consentSources[customerId] }) });
            setConsentConfirmed((current) => ({ ...current, [customerId]: false }));
            setConsentSources((current) => ({ ...current, [customerId]: "" }));
            setNotice(optedIn ? "Customer consent recorded for this WhatsApp number." : "Customer opted out. Future reminders are blocked.");
        });
    }
    const dryRun = connection?.mode === "dry-run";
    return <main className={styles.page}>
    <header className={styles.header}><div><div className={styles.eyebrow}><Bell size={16}/> PAYMENT FOLLOW-UP</div><h1>WhatsApp Reminders</h1><p>Review outstanding invoices, record customer consent, and track reminders.</p></div>
      <button disabled={!!busy} onClick={() => void action("refresh", async () => { })}><RefreshCw size={16}/> Refresh</button></header>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {notice && <div className={styles.notice} role="status">{notice}</div>}
    <section className={styles.card} aria-label="WhatsApp connection">
      <div className={styles.sectionTitle}><h2><ShieldCheck size={19}/> WhatsApp connection</h2><span className={styles.badge}>{connection?.mode || "Loading"}</span></div>
      <p>{connection?.note || "Checking local configuration…"}</p>
      {connection && <><div className={styles.metrics}>
        <div><span>Configuration</span><strong>{connection.configured ? "Present" : "Incomplete"}</strong></div>
        <div><span>Last Meta configuration check</span><strong>{connection.lastConnectionCheck?.status || "Not verified"}</strong></div>
        <div><span>Sending</span><strong>{dryRun ? "Simulation only" : connection.sendingEnabled && connection.assignedToAccount ? "Enabled by server" : "Disabled"}</strong></div>
        <div><span>Scheduler</span><strong>{connection.schedulerEnabled ? "Server enabled" : "Server disabled"}</strong></div>
      </div><p className={styles.muted}>Delivery remains unverified until a signed webhook arrives. {connection.lastConnectionCheck && `Last check: ${date(connection.lastConnectionCheck.checkedAt)} — ${connection.lastConnectionCheck.message}`}</p>
      <button disabled={!!busy || dryRun || !connection.assignedToAccount || !connection.configured} onClick={() => void action("connection", async () => { const result = await api<{
            message: string;
        }>("/connection-check", { method: "POST", body: "{}" }); setNotice(result.message); })}>Check Meta configuration (no message)</button>
      <p className={styles.muted}>Template: {connection.templateName} · {connection.templateLanguage}. No credentials are shown here.</p>
      {!connection.assignedToAccount && <p className={styles.error}>This login is not assigned to the configured Meta business account.</p>}
      {!!connection.missing.length && <details><summary>Missing server configuration</summary><p className={styles.muted}>{connection.missing.join(", ")}</p></details>}</>}
    </section>
    <section className={styles.card}>
      <h2>Weekly reminder settings</h2><p className={styles.muted}>All times use India Standard Time. Manual reminders also respect these business hours. One attempt per invoice, Monday–Sunday, in each mode.</p>
      <form onSubmit={event => { event.preventDefault(); void action("settings", async () => { await api("/settings", { method: "PUT", body: JSON.stringify(settings) }); setNotice("Reminder settings saved."); }); }}>
        <div className={styles.formGrid}>
          <label>Business name<input required maxLength={120} value={settings.businessName} onChange={e => setSettings({ ...settings, businessName: e.target.value })}/></label>
          <label>Reminder day<select value={settings.weekday} onChange={e => setSettings({ ...settings, weekday: Number(e.target.value) })}>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>
          <label>Reminder time<input type="time" required value={settings.reminderTime} onChange={e => setSettings({ ...settings, reminderTime: e.target.value })}/></label>
          <label>Business hours start<input type="time" required value={settings.businessStart} onChange={e => setSettings({ ...settings, businessStart: e.target.value })}/></label>
          <label>Business hours end<input type="time" required value={settings.businessEnd} onChange={e => setSettings({ ...settings, businessEnd: e.target.value })}/></label>
        </div>
        <div className={styles.formFooter}><label className={styles.checkbox}><input type="checkbox" checked={settings.weeklyEnabled} onChange={e => setSettings({ ...settings, weeklyEnabled: e.target.checked })}/> Enable weekly reminders for this account</label><button type="submit" disabled={!!busy || loading}>Save settings</button></div>
      </form>
    </section>
    <section className={styles.card}>
      <div className={styles.sectionTitle}><h2>Outstanding invoices</h2><span className={styles.muted}>{invoiceTotal} invoices</span></div>
      <p className={styles.muted}>Invoices without a recorded owner are excluded. New invoices created while signed in have ownership recorded. Walk-in invoices need a linked customer and explicit WhatsApp consent.</p>
      {loading ? <p>Loading…</p> : !invoices.length ? <div className={styles.empty}>No outstanding invoices assigned to this account.</div> : <div className={styles.tableWrap}><table><thead><tr><th>Invoice / customer</th><th>Outstanding / due</th><th>Consent and WhatsApp</th><th>Reminder</th></tr></thead><tbody>{invoices.map(invoice => {
                const customerId = invoice.customer?._id || "";
                const optedIn = invoice.consent?.optedIn && invoice.consent.numberMatches && !invoice.consent.optedOutAt;
                return <tr key={invoice._id}><td><strong>{invoice.invoiceNumber}</strong><span>{invoice.customer?.name || invoice.customerName || "Walk-in"}</span></td>
          <td><strong>{currency(invoice.balanceAmount)}</strong><span>{date(invoice.dueDate)}</span></td>
          <td><span>{invoice.customer?.whatsappNumber || "No WhatsApp number"}</span>{customerId && (optedIn ? <div><small>Consent recorded: {invoice.consent?.consentSource}</small><button className={styles.subtle} disabled={!!busy} onClick={() => void consent(invoice, false)}>Record opt-out</button></div> : <div className={styles.consent}>
            <label className={styles.checkbox}><input type="checkbox" checked={!!consentConfirmed[customerId]} onChange={e => setConsentConfirmed({ ...consentConfirmed, [customerId]: e.target.checked })}/> Customer explicitly agreed to payment reminders</label>
            <input aria-label={`Consent source for ${invoice.customer?.name}`} maxLength={300} placeholder="Consent source and date" value={consentSources[customerId] || ""} onChange={e => setConsentSources({ ...consentSources, [customerId]: e.target.value })}/>
            <button className={styles.subtle} disabled={!!busy || !invoice.customer?.whatsappNumber} onClick={() => void consent(invoice, true)}>Record consent</button></div>)}</td>
          <td>{invoice.ineligibleReason && <small className={styles.reason}>{label(invoice.ineligibleReason)}</small>}<button disabled={!!busy || !!invoice.ineligibleReason || (!dryRun && (!connection?.sendingEnabled || !connection.assignedToAccount))} onClick={() => {
                        if (!dryRun && !window.confirm(`Send a real ${connection?.mode} WhatsApp reminder to ${invoice.customer?.whatsappNumber}?`))
                            return;
                        void action(invoice._id, async () => { const response = await api<{
                            message: string;
                        }>(`/invoices/${invoice._id}/remind`, { method: "POST", body: "{}" }); setNotice(response.message); });
                    }}><Send size={15}/>{busy === invoice._id ? "Processing…" : dryRun ? "Record dry run" : "Send reminder"}</button></td></tr>;
            })}</tbody></table></div>}
      <div className={styles.pagination}><button disabled={!!busy || invoicePage <= 1} onClick={() => setInvoicePage(invoicePage - 1)}>Previous</button><span>Page {invoicePage}</span><button disabled={!!busy || invoicePage * 50 >= invoiceTotal} onClick={() => setInvoicePage(invoicePage + 1)}>Next</button></div>
    </section>
    <section className={styles.card}>
      <div className={styles.sectionTitle}><h2>Reminder history</h2><span className={styles.muted}>{historyTotal} attempts</span></div>
      <p className={styles.muted}>A dry run never means sent. “Accepted” means Meta accepted a request; sent, delivered, and read require signed webhook events. Uncertain attempts are not automatically retried.</p>
      {!reminders.length ? <div className={styles.empty}>No reminder attempts recorded.</div> : <div className={styles.tableWrap}><table><thead><tr><th>Invoice / recipient</th><th>Amount / mode</th><th>Outcome / delivery</th><th>Recorded</th></tr></thead><tbody>{reminders.map(reminder => <tr key={reminder._id}>
        <td><strong>{reminder.invoiceNumber}</strong><span>{reminder.recipient || "No valid recipient"}</span></td><td><strong>{currency(reminder.outstandingAmount)}</strong><span>{reminder.mode} · {reminder.source}</span></td>
        <td><span className={styles.badge}>{reminder.outcome === "simulated" ? "Dry run — not sent" : reminder.outcome === "uncertain" ? "Uncertain — reconcile" : `${reminder.outcome} / ${reminder.status}`}</span>{reminder.messageId && <small className={styles.messageId}>{reminder.messageId}</small>}{reminder.error && <small className={styles.reason}>{reminder.error.code}: {reminder.error.message}</small>}</td><td>{date(reminder.createdAt)}</td></tr>)}</tbody></table></div>}
      <div className={styles.pagination}><button disabled={!!busy || historyPage <= 1} onClick={() => setHistoryPage(historyPage - 1)}>Previous</button><span>Page {historyPage}</span><button disabled={!!busy || historyPage * 50 >= historyTotal} onClick={() => setHistoryPage(historyPage + 1)}>Next</button></div>
    </section>
  </main>;
}
