"use client";
import { useState } from "react";
import styles from "../whatsapp/whatsapp.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
type Diagnostic = {
    checkedAt: string;
    requestMade: boolean;
    authentication: "succeeded" | "failed" | "unverified";
    phoneAccessible: boolean | null;
    phoneNumberId: string | null;
    returnedPhoneNumberId: string | null;
    displayPhoneNumber: string | null;
    verifiedName: string | null;
    httpStatus: number | null;
    apiVersion: string | null;
    note: string;
    error: {
        code: string;
        subcode?: string | null;
        message: string;
    } | null;
};
export default function WhatsAppDiagnosticPage() {
    const [result, setResult] = useState<Diagnostic | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
    async function run() {
        if (busy)
            return;
        setBusy(true);
        setError("");
        setResult(null);
        try {
            const response = await fetch(`${API_URL}/whatsapp-diagnostic/phone-number`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` }, cache: "no-store" });
            const body = await response.json();
            if (!response.ok)
                throw new Error(body.message || "Diagnostic could not run.");
            setResult(body);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : "Diagnostic could not run.");
        }
        finally {
            setBusy(false);
        }
    }
    return <main className={styles.page}><header className={styles.header}><div><div className={styles.eyebrow}>READ-ONLY CLOUD API CHECK</div><h1>WhatsApp connection diagnostic</h1><p>Check authentication and access to the configured business phone number. No messages or media uploads.</p></div></header>
  <section className={styles.card}><h2>Phone Number Details</h2><p>This check works independently of reminder/invoice sending modes. It does not enable live sending, scheduling or change either module.</p><p className={styles.muted}>Credentials are read only on the backend. The configured business owner must be signed in. Nothing runs automatically when this page opens.</p><button disabled={busy} onClick={() => void run()}>{busy ? "Checking Meta…" : "Run read-only diagnostic"}</button></section>
  {error && <div className={styles.error} role="alert">{error}</div>}
  {result && <section className={styles.card} aria-live="polite"><h2>Diagnostic result</h2><div className={styles.metrics}>
   <div><span>Authentication</span><strong>{result.authentication}</strong></div><div><span>Phone accessible</span><strong>{result.phoneAccessible === null ? "Unverified" : result.phoneAccessible ? "Yes" : "No"}</strong></div>
   <div><span>Meta request</span><strong>{result.requestMade ? "GET attempted" : "Not made"}</strong></div><div><span>HTTP status</span><strong>{result.httpStatus ?? "Not available"}</strong></div>
  </div><dl><dt>Configured phone number ID</dt><dd>{result.phoneNumberId || "Not configured"}</dd><dt>Returned phone number ID</dt><dd>{result.returnedPhoneNumberId || "Not returned"}</dd><dt>Display phone number</dt><dd>{result.displayPhoneNumber || "Not returned"}</dd><dt>Verified name</dt><dd>{result.verifiedName || "Not returned"}</dd><dt>API version</dt><dd>{result.apiVersion || "Invalid configuration"}</dd><dt>Checked</dt><dd>{new Date(result.checkedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</dd></dl>
   {result.error && <div className={styles.error}><strong>{result.error.code}{result.error.subcode ? ` / ${result.error.subcode}` : ""}</strong><p>{result.error.message}</p></div>}<p className={styles.muted}>{result.note}</p></section>}
 </main>;
}
