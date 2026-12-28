"use client";

import RowActionMenu from "@/components/RowActionMenu";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  FileText,
  LogOut,
  MessageSquare,
  Play,
  QrCode,
  RefreshCw,
  Send,
  Unplug,
} from "lucide-react";
import baseStyles from "../whatsapp/whatsapp.module.css";
import styles from "./agent.module.css";
import { useHasPermission } from "@/lib/usePermission";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type AgentState = {
  status: string;
  connected: boolean;
  hasSavedSession: boolean;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  phoneNumber: string | null;
  displayName: string | null;
  connectedAt: string | null;
  lastError: string | null;
  queueLength: number;
};

type AgentSettings = {
  businessName: string;
  agentAutoSendInvoices: boolean;
  agentWeeklyEnabled: boolean;
  timezone: string;
  weekday: number;
  reminderTime: string;
  businessStart: string;
  businessEnd: string;
};

type AgentInvoiceRow = {
  _id: string;
  invoiceNumber: string;
  invoiceDate?: string;
  createdAt?: string;
  dueDate?: string;
  grandTotal: number;
  paidAmount: number;
  balanceAmount: number;
  paymentStatus: string;
  customerName?: string;
  customer?: {
    _id: string;
    name: string;
    phone?: string;
    whatsappNumber?: string;
  };
  recipient: string | null;
  overdue: boolean;
  invoiceIneligibleReason: string | null;
  reminderIneligibleReason: string | null;
  lastAgentInvoiceDelivery?: {
    _id: string;
    status: string;
    outcome: string;
    createdAt: string;
  } | null;
  lastAgentReminder?: {
    _id: string;
    status: string;
    outcome: string;
    createdAt: string;
  } | null;
};

type HistoryRow = {
  _id: string;
  kind: "invoice" | "reminder";
  invoiceId: string;
  invoiceNumber: string;
  recipient: string;
  outstandingAmount?: number;
  status: string;
  outcome: string;
  source: string;
  messageId?: string;
  filename?: string;
  hasPdf?: boolean;
  error?: { code: string; message: string };
  createdAt: string;
};

type PreviewPayload = {
  type: "invoice" | "reminder";
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  recipient: string | null;
  text: string;
  waMeUrl: string | null;
  ineligibleReason: string | null;
};

type SweepReport = {
  dryRun: boolean;
  totalEvaluated: number;
  eligibleCount: number;
  sentCount: number;
  skippedCount: number;
  failedCount: number;
  results: Array<{
    invoiceId: string;
    invoiceNumber: string;
    customerName: string;
    recipient: string | null;
    outstandingAmount: number;
    overdue?: boolean;
    action: string;
    reason?: string | null;
    waMeUrl?: string | null;
  }>;
};

const defaultSettings: AgentSettings = {
  businessName: "",
  agentAutoSendInvoices: false,
  agentWeeklyEnabled: false,
  timezone: "Asia/Kolkata",
  weekday: 6,
  reminderTime: "10:00",
  businessStart: "09:00",
  businessEnd: "18:00",
};

const money = (value?: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(value || 0)
  );

const formatDate = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
      }).format(new Date(value))
    : "Not set";

const humanLabel = (value?: string | null) =>
  value ? value.toLowerCase().replaceAll("_", " ") : "";

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}/whatsapp-agent${path}`, {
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
    throw new Error(body.message || "WhatsApp Agent request failed.");
  }
  return body;
}

async function fetchAgentSnapshot(signal?: AbortSignal) {
  const [statusData, invoicesData, historyData] = await Promise.all([
    api<{
      agent: AgentState;
      settings: AgentSettings;
      stats: { sentInvoicesCount: number; sentRemindersCount: number };
    }>("/status", { signal }),
    api<{ invoices: AgentInvoiceRow[] }>("/invoices?scope=all", { signal }),
    api<{ history: HistoryRow[] }>("/history", { signal }),
  ]);
  return {
    agent: statusData.agent,
    settings: statusData.settings,
    stats: statusData.stats,
    invoices: invoicesData.invoices,
    history: historyData.history,
  };
}

export default function WhatsAppAgentPage() {
  const canManageWhatsapp = useHasPermission("whatsapp:manage");
  const [agent, setAgent] = useState<AgentState | null>(null);
  const [settings, setSettings] = useState<AgentSettings>(defaultSettings);
  const [stats, setStats] = useState({ sentInvoicesCount: 0, sentRemindersCount: 0 });
  const [invoices, setInvoices] = useState<AgentInvoiceRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [activeTab, setActiveTab] = useState<"invoices" | "reminders" | "history">("invoices");
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [sweepReport, setSweepReport] = useState<SweepReport | null>(null);
  const [ignoreHours, setIgnoreHours] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const applySnapshot = useCallback(
    (data: Awaited<ReturnType<typeof fetchAgentSnapshot>>) => {
      setAgent(data.agent);
      setSettings(data.settings);
      setStats(data.stats);
      setInvoices(data.invoices);
      setHistory(data.history);
    },
    []
  );

  const loadAll = useCallback(async () => {
    applySnapshot(await fetchAgentSnapshot());
  }, [applySnapshot]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAgentSnapshot(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) applySnapshot(data);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Could not load WhatsApp Agent.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [applySnapshot]);

  const shouldPoll = agent?.status === "connecting" || agent?.status === "qr_ready";
  useEffect(() => {
    if (!shouldPoll) return;
    let active = true;
    const timer = setInterval(() => {
      void api<{
        agent: AgentState;
        stats: { sentInvoicesCount: number; sentRemindersCount: number };
      }>("/status")
        .then((data) => {
          if (!active) return;
          setAgent(data.agent);
          setStats(data.stats);
          if (data.agent.connected) {
            setNotice("WhatsApp Agent connected! You can now send GST PDFs and reminders for free.");
          }
        })
        .catch(() => {});
    }, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [shouldPoll]);

  const outstandingInvoices = useMemo(
    () => invoices.filter((inv) => Number(inv.balanceAmount) > 0 && inv.paymentStatus !== "PAID"),
    [invoices]
  );

  async function runAction(key: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await work();
      await loadAll();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Request failed.");
      await loadAll().catch(() => {});
    } finally {
      setBusy("");
    }
  }

  async function openPreview(invoiceId: string, type: "invoice" | "reminder") {
    setError("");
    try {
      setBusy(`preview-${invoiceId}-${type}`);
      const data = await api<{ preview: PreviewPayload }>(
        `/invoices/${invoiceId}/preview?type=${type}`
      );
      setPreview(data.preview);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not build message preview.");
    } finally {
      setBusy("");
    }
  }

  async function downloadSentPdf(row: HistoryRow) {
    await runAction(`pdf-${row._id}`, async () => {
      const response = await fetch(
        `${API_URL}/whatsapp-invoice-delivery/invoices/${row.invoiceId}/deliveries/${row._id}/pdf`,
        {
          headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` },
        }
      );
      if (!response.ok) throw new Error("PDF is not available for this delivery record.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.filename || "Invoice.pdf";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    });
  }

  const connected = !!agent?.connected;

  return (
    <main className={baseStyles.page}>
      <header className={baseStyles.header}>
        <div>
          <div className={baseStyles.eyebrow}>
            <MessageSquare size={16} /> ZERO-COST DIRECT AGENT
          </div>
          <h1>WhatsApp Invoice &amp; Reminder Agent</h1>
          <p>
            Link your WhatsApp once via QR code to send GST Invoice PDFs and automated payment
            reminders directly to buyers with ₹0 Meta API fees.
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

      {/* Connection & QR Section */}
      <section className={baseStyles.card} aria-label="WhatsApp Agent connection">
        <div className={baseStyles.sectionTitle}>
          <h2>
            <QrCode size={19} /> Linked WhatsApp Session
          </h2>
          <span className={connected ? styles.pillGood : styles.pillNeutral}>
            {connected ? "Connected" : humanLabel(agent?.status || "disconnected")}
          </span>
        </div>

        <div className={baseStyles.metrics}>
          <div>
            <span>Linked Phone</span>
            <strong>{agent?.phoneNumber ? `+${agent.phoneNumber}` : "Not linked"}</strong>
          </div>
          <div>
            <span>Invoices Sent (Agent)</span>
            <strong>{stats.sentInvoicesCount}</strong>
          </div>
          <div>
            <span>Reminders Sent (Agent)</span>
            <strong>{stats.sentRemindersCount}</strong>
          </div>
          <div>
            <span>API Cost</span>
            <strong>₹0 / message</strong>
          </div>
        </div>

        {agent?.lastError && <p className={baseStyles.reason}>{agent.lastError}</p>}

        {canManageWhatsapp ? (
          <div className={styles.actionsRow}>
            {!connected && (
              <button
                disabled={!!busy}
                onClick={() =>
                  void runAction("connect", async () => {
                    const res = await api<{ message: string }>("/connect", {
                      method: "POST",
                      body: "{}",
                    });
                    setNotice(res.message);
                  })
                }
              >
                <QrCode size={15} />{" "}
                {agent?.status === "qr_ready" ? "QR Active — Scan Below" : "Connect WhatsApp (Free QR)"}
              </button>
            )}
            {connected && (
              <button
                className={baseStyles.subtle}
                disabled={!!busy}
                onClick={() =>
                  void runAction("disconnect", async () => {
                    const res = await api<{ message: string }>("/disconnect", {
                      method: "POST",
                      body: "{}",
                    });
                    setNotice(res.message);
                  })
                }
              >
                <Unplug size={15} /> Disconnect (Keep Session)
              </button>
            )}
            {(connected || agent?.hasSavedSession) && (
              <button
                className={baseStyles.subtle}
                disabled={!!busy}
                onClick={() => {
                  if (!window.confirm("Unlink this WhatsApp device and clear local session?")) return;
                  void runAction("logout", async () => {
                    const res = await api<{ message: string }>("/logout", {
                      method: "POST",
                      body: "{}",
                    });
                    setNotice(res.message);
                  });
                }}
              >
                <LogOut size={15} /> Unlink Device
              </button>
            )}
          </div>
        ) : (
          <p className={baseStyles.muted}>
            Session linking, automation rules, and batch sweeps are managed by Administrators and Managers. You can preview and send individual GST invoices and payment reminders below.
          </p>
        )}

        {agent?.status === "qr_ready" && agent.qrDataUrl && (
          <div className={styles.qrWrap}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={agent.qrDataUrl}
              alt="Scan this QR code in WhatsApp Linked Devices"
              className={styles.qrImage}
            />
            <div>
              <strong>Scan with your business WhatsApp</strong>
              <ol className={styles.qrSteps}>
                <li>Open WhatsApp on your phone.</li>
                <li>Go to Settings / Menu → Linked Devices → Link a Device.</li>
                <li>Point your phone camera at this QR code. Status updates automatically.</li>
              </ol>
            </div>
          </div>
        )}
      </section>

      {/* Automation & Batch Sweep Settings */}
      {canManageWhatsapp && (
      <section className={baseStyles.card} aria-label="Agent automation settings">
        <div className={baseStyles.sectionTitle}>
          <h2>
            <Bell size={19} /> Autonomous Agent Rules &amp; Batch Reminder Sweep
          </h2>
        </div>
        <p className={baseStyles.muted}>
          Anti-spam protection is active: messages are serialized with human-like spacing, paid
          invoices are automatically skipped, and weekly reminders never repeat in the same week.
        </p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void runAction("settings", async () => {
              const res = await api<{ message: string }>("/settings", {
                method: "PUT",
                body: JSON.stringify(settings),
              });
              setNotice(res.message);
            });
          }}
        >
          <div className={baseStyles.formGrid}>
            <label>
              Business name
              <input
                required
                maxLength={120}
                value={settings.businessName}
                onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
              />
            </label>
            <label>
              Weekly reminder day
              <select
                value={settings.weekday}
                onChange={(e) => setSettings({ ...settings, weekday: Number(e.target.value) })}
              >
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map(
                  (day, index) => (
                    <option key={day} value={index}>
                      {day}
                    </option>
                  )
                )}
              </select>
            </label>
            <label>
              Reminder time (IST)
              <input
                type="time"
                required
                value={settings.reminderTime}
                onChange={(e) => setSettings({ ...settings, reminderTime: e.target.value })}
              />
            </label>
            <label>
              Business hours start
              <input
                type="time"
                required
                value={settings.businessStart}
                onChange={(e) => setSettings({ ...settings, businessStart: e.target.value })}
              />
            </label>
            <label>
              Business hours end
              <input
                type="time"
                required
                value={settings.businessEnd}
                onChange={(e) => setSettings({ ...settings, businessEnd: e.target.value })}
              />
            </label>
          </div>

          <div className={styles.toggleGroup}>
            <label className={baseStyles.checkbox}>
              <input
                type="checkbox"
                checked={settings.agentAutoSendInvoices}
                onChange={(e) =>
                  setSettings({ ...settings, agentAutoSendInvoices: e.target.checked })
                }
              />
              Automatically send GST Invoice PDF on WhatsApp when a new sale is saved (for opted-in
              customers while connected)
            </label>
            <label className={baseStyles.checkbox}>
              <input
                type="checkbox"
                checked={settings.agentWeeklyEnabled}
                onChange={(e) => setSettings({ ...settings, agentWeeklyEnabled: e.target.checked })}
              />
              Enable autonomous weekly payment reminder sweep for opted-in buyers with pending
              balances
            </label>
          </div>

          <div className={baseStyles.formFooter}>
            <div className={styles.actionsRow}>
              <button type="submit" disabled={!!busy || loading}>
                <CheckCircle2 size={15} /> Save Agent Settings
              </button>
              <button
                type="button"
                className={baseStyles.subtle}
                disabled={!!busy || loading}
                onClick={() =>
                  void runAction("sweep-dry", async () => {
                    const res = await api<{ report: SweepReport; message: string }>(
                      "/run-reminders",
                      {
                        method: "POST",
                        body: JSON.stringify({ dryRun: true, ignoreBusinessHours: ignoreHours }),
                      }
                    );
                    setSweepReport(res.report);
                    setNotice(res.message);
                  })
                }
              >
                Preview Sweep (Dry Run)
              </button>
              <button
                type="button"
                disabled={!!busy || loading || !connected}
                onClick={() => {
                  if (
                    !window.confirm(
                      "Run the WhatsApp Reminder Agent now to message all eligible unpaid buyers?"
                    )
                  ) {
                    return;
                  }
                  void runAction("sweep-live", async () => {
                    const res = await api<{ report: SweepReport; message: string }>(
                      "/run-reminders",
                      {
                        method: "POST",
                        body: JSON.stringify({ dryRun: false, ignoreBusinessHours: ignoreHours }),
                      }
                    );
                    setSweepReport(res.report);
                    setNotice(res.message);
                  });
                }}
              >
                <Play size={15} /> Run Reminder Agent Now
              </button>
            </div>
            <label className={baseStyles.checkbox}>
              <input
                type="checkbox"
                checked={ignoreHours}
                onChange={(e) => setIgnoreHours(e.target.checked)}
              />
              Allow manual send outside IST business hours
            </label>
          </div>
        </form>

        {sweepReport && (
          <div className={styles.previewBox}>
            <div className={baseStyles.sectionTitle}>
              <strong>
                {sweepReport.dryRun ? "Dry-Run Reminder Preview" : "Reminder Sweep Execution Report"}
              </strong>
              <span className={baseStyles.muted}>
                Evaluated {sweepReport.totalEvaluated} ·{" "}
                {sweepReport.dryRun
                  ? `${sweepReport.eligibleCount} eligible`
                  : `${sweepReport.sentCount} sent`}{" "}
                · {sweepReport.skippedCount} skipped · {sweepReport.failedCount} failed
              </span>
            </div>
            {sweepReport.results.length > 0 && (
              <div className={baseStyles.tableWrap}>
                <table>
                  <thead>
                    <tr>
                      <th>Invoice / Buyer</th>
                      <th>Balance</th>
                      <th>Action</th>
                      <th>Details / Fallback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sweepReport.results.map((r) => (
                      <tr key={r.invoiceId}>
                        <td>
                          <strong>{r.invoiceNumber}</strong>
                          <span>{r.customerName}</span>
                        </td>
                        <td>{money(r.outstandingAmount)}</td>
                        <td>
                          <span
                            className={
                              r.action === "sent" || r.action === "would_send"
                                ? styles.pillGood
                                : r.action === "failed"
                                  ? styles.pillWarn
                                  : styles.pillNeutral
                            }
                          >
                            {humanLabel(r.action)}
                          </span>
                        </td>
                        <td>
                          {r.reason && (
                            <small className={baseStyles.reason}>{humanLabel(r.reason)}</small>
                          )}
                          {r.waMeUrl && (
                            <a
                              href={r.waMeUrl}
                              target="_blank"
                              rel="noreferrer"
                              className={styles.waLink}
                            >
                              <ExternalLink size={13} /> Open in WhatsApp
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Preview Box */}
      {preview && (
        <section className={baseStyles.card} aria-label="WhatsApp message preview">
          <div className={baseStyles.sectionTitle}>
            <h2>
              Preview ({preview.type === "invoice" ? "GST Invoice PDF Message" : "Payment Reminder"}
              ) — {preview.invoiceNumber}
            </h2>
            <button className={baseStyles.subtle} onClick={() => setPreview(null)}>
              Close
            </button>
          </div>
          <p className={baseStyles.muted}>
            Recipient: <strong>{preview.recipient ? `+${preview.recipient}` : "Missing valid number"}</strong>{" "}
            · Customer: <strong>{preview.customerName}</strong>
          </p>
          <pre className={styles.previewText}>{preview.text}</pre>
          <div className={styles.actionsRow}>
            {preview.waMeUrl && (
              <a href={preview.waMeUrl} target="_blank" rel="noreferrer" className={styles.waLink}>
                <ExternalLink size={15} /> Open in WhatsApp (Free Click-to-Chat Fallback)
              </a>
            )}
            <Link href={`/invoices/${preview.invoiceId}`} className={styles.waLink}>
              <FileText size={15} /> Open Invoice Page
            </Link>
          </div>
        </section>
      )}

      {/* Main Action Tabs */}
      <section className={baseStyles.card}>
        <div className={styles.tabs}>
          <button
            className={`${styles.tabBtn} ${activeTab === "invoices" ? styles.tabActive : ""}`}
            onClick={() => setActiveTab("invoices")}
          >
            <FileText size={15} /> Send GST Invoices ({invoices.length})
          </button>
          <button
            className={`${styles.tabBtn} ${activeTab === "reminders" ? styles.tabActive : ""}`}
            onClick={() => setActiveTab("reminders")}
          >
            <Bell size={15} /> Buyer Payment Reminders ({outstandingInvoices.length})
          </button>
          <button
            className={`${styles.tabBtn} ${activeTab === "history" ? styles.tabActive : ""}`}
            onClick={() => setActiveTab("history")}
          >
            <MessageSquare size={15} /> Agent Audit Log ({history.length})
          </button>
        </div>

        {loading ? (
          <p>Loading WhatsApp Agent workspace…</p>
        ) : activeTab === "invoices" ? (
          !invoices.length ? (
            <div className={baseStyles.empty}>No saved invoices found yet.</div>
          ) : (
            <div className={baseStyles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Invoice / Buyer</th>
                    <th>Total / Status</th>
                    <th>WhatsApp Number</th>
                    <th>Agent Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const alreadySent =
                      inv.lastAgentInvoiceDelivery &&
                      inv.lastAgentInvoiceDelivery.outcome === "accepted";
                    return (
                      <tr key={inv._id}>
                        <td>
                          <strong>
                            <Link href={`/invoices/${inv._id}`}>{inv.invoiceNumber}</Link>
                          </strong>
                          <span>{inv.customer?.name || inv.customerName || "Walk-in"}</span>
                        </td>
                        <td>
                          <strong>{money(inv.grandTotal)}</strong>
                          <span>{inv.paymentStatus}</span>
                        </td>
                        <td>{inv.recipient ? `+${inv.recipient}` : "Missing valid number"}</td>
                        <td>
                          {inv.lastAgentInvoiceDelivery ? (
                            <span
                              className={
                                ["sent", "delivered", "read"].includes(
                                  inv.lastAgentInvoiceDelivery.status
                                )
                                  ? styles.pillGood
                                  : styles.pillWarn
                              }
                            >
                              {inv.lastAgentInvoiceDelivery.status}
                            </span>
                          ) : (
                            <span className={styles.pillNeutral}>Not sent</span>
                          )}
                          {inv.invoiceIneligibleReason && (
                            <small className={baseStyles.reason}>
                              {humanLabel(inv.invoiceIneligibleReason)}
                            </small>
                          )}
                        </td>
                        <td>
                          <RowActionMenu
                            label={`Actions for WhatsApp invoice ${inv.invoiceNumber}`}
                            busyLabel={busy === `inv-${inv._id}` ? "Sending PDF" : undefined}
                            actions={[
                              {
                                label: busy === `inv-${inv._id}`
                                  ? "Sending PDF…"
                                  : alreadySent ? "Resend PDF" : "Send PDF",
                                disabled: !!busy || !connected || !!inv.invoiceIneligibleReason,
                                onSelect: () => {
                                  if (
                                    alreadySent &&
                                    !window.confirm(
                                      `Resend GST Invoice PDF ${inv.invoiceNumber} to +${inv.recipient}?`
                                    )
                                  ) {
                                    return;
                                  }
                                  void runAction(`inv-${inv._id}`, async () => {
                                    const res = await api<{ message: string }>(
                                      `/invoices/${inv._id}/send-invoice`,
                                      {
                                        method: "POST",
                                        body: JSON.stringify({ allowResend: !!alreadySent }),
                                      }
                                    );
                                    setNotice(res.message);
                                  });
                                },
                              },
                              {
                                label: "Preview / wa.me",
                                disabled: !!busy,
                                onSelect: () => void openPreview(inv._id, "invoice"),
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
          )
        ) : activeTab === "reminders" ? (
          !outstandingInvoices.length ? (
            <div className={baseStyles.empty}>All invoices are paid — no buyer reminders due!</div>
          ) : (
            <div className={baseStyles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Invoice / Buyer</th>
                    <th>Outstanding / Due Date</th>
                    <th>WhatsApp Number</th>
                    <th>Last Reminder</th>
                    <th>Send Reminder</th>
                  </tr>
                </thead>
                <tbody>
                  {outstandingInvoices.map((inv) => (
                    <tr key={inv._id}>
                      <td>
                        <strong>
                          <Link href={`/invoices/${inv._id}`}>{inv.invoiceNumber}</Link>
                        </strong>
                        <span>{inv.customer?.name || inv.customerName || "Walk-in"}</span>
                      </td>
                      <td>
                        <strong>{money(inv.balanceAmount)}</strong>
                        <span>
                          {formatDate(inv.dueDate)}{" "}
                          {inv.overdue && <span className={styles.pillWarn}>Overdue</span>}
                        </span>
                      </td>
                      <td>{inv.recipient ? `+${inv.recipient}` : "Missing valid number"}</td>
                      <td>
                        {inv.lastAgentReminder ? (
                          <span
                            className={
                              ["sent", "delivered", "read"].includes(inv.lastAgentReminder.status)
                                ? styles.pillGood
                                : styles.pillWarn
                            }
                          >
                            {inv.lastAgentReminder.status}
                          </span>
                        ) : (
                          <span className={styles.pillNeutral}>None yet</span>
                        )}
                        {inv.reminderIneligibleReason && (
                          <small className={baseStyles.reason}>
                            {humanLabel(inv.reminderIneligibleReason)}
                          </small>
                        )}
                      </td>
                      <td>
                        <div className={styles.actionsRow}>
                          <button
                            disabled={!!busy || !connected || !!inv.reminderIneligibleReason}
                            onClick={() => {
                              if (
                                !window.confirm(
                                  `Send payment reminder for ${inv.invoiceNumber} (${money(
                                    inv.balanceAmount
                                  )}) to +${inv.recipient}?`
                                )
                              ) {
                                return;
                              }
                              void runAction(`rem-${inv._id}`, async () => {
                                const res = await api<{ message: string }>(
                                  `/invoices/${inv._id}/send-reminder`,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({ ignoreBusinessHours: ignoreHours }),
                                  }
                                );
                                setNotice(res.message);
                              });
                            }}
                          >
                            <Send size={14} />{" "}
                            {busy === `rem-${inv._id}` ? "Sending…" : "Send Reminder"}
                          </button>
                          <button
                            className={baseStyles.subtle}
                            disabled={!!busy}
                            onClick={() => void openPreview(inv._id, "reminder")}
                          >
                            Preview / wa.me
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : !history.length ? (
          <div className={baseStyles.empty}>No WhatsApp Agent messages recorded yet.</div>
        ) : (
          <div className={baseStyles.tableWrap}>
            <table>
              <thead>
                <tr>
                  <th>Type / Invoice</th>
                  <th>Recipient</th>
                  <th>Status / Receipt</th>
                  <th>Details</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={`${row.kind}-${row._id}`}>
                    <td>
                      <strong>{row.kind === "invoice" ? "Invoice PDF" : "Payment Reminder"}</strong>
                      <span>
                        {row.invoiceNumber} · {row.source}
                      </span>
                    </td>
                    <td>{row.recipient ? `+${row.recipient}` : "—"}</td>
                    <td>
                      <span
                        className={
                          ["sent", "delivered", "read"].includes(row.status)
                            ? styles.pillGood
                            : styles.pillWarn
                        }
                      >
                        {row.outcome} / {row.status}
                      </span>
                    </td>
                    <td>
                      {row.hasPdf && (
                        <button
                          className={baseStyles.subtle}
                          disabled={!!busy}
                          onClick={() => void downloadSentPdf(row)}
                        >
                          Download PDF
                        </button>
                      )}
                      {row.messageId && (
                        <small className={baseStyles.messageId}>{row.messageId}</small>
                      )}
                      {row.error && (
                        <small className={baseStyles.reason}>
                          {row.error.code}: {row.error.message}
                        </small>
                      )}
                    </td>
                    <td>{formatDate(row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
