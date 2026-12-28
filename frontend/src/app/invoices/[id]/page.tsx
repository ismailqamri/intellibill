"use client";
import CompanyLogoMark from "@/components/CompanyLogoMark";

import { Button } from "@/components/ui/button";
import { useInvoicePaymentRefresh } from "@/lib/invoicePaymentRefresh";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

import {
  openInvoicePdf,
  PdfInvoice,
  PdfCompanySettings,
} from "@/lib/invoicePdf";
import InvoicePaymentPanel from "@/components/invoice/InvoicePaymentPanel";
import styles from "../../whatsapp/whatsapp.module.css";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
const money = (n?: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    n || 0,
  );
type Details = {
  invoice: PdfInvoice & { customer?: { name?: string } | null };
  settings: PdfCompanySettings | null;
};
export default function InvoiceDetails() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  useInvoicePaymentRefresh(() => refresh((n) => n + 1));
  useEffect(() => {
    const controller = new AbortController();
    async function request(path: string) {
      const response = await fetch(API_URL + path, {
        signal: controller.signal,
        headers: { Authorization: "Bearer " + localStorage.getItem("token") },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.message || "Unable to load invoice.");
      return body;
    }
    Promise.all([
      request("/invoices/" + id),
      request("/settings").catch(() => ({ settings: null })),
    ])
      .then(([bill, company]) => {
        if (!controller.signal.aborted) {
          setData({ invoice: bill.invoice, settings: company.settings });
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, revision]);
  if (!data)
    return (
      <main className={styles.page}>
        <p role="status">{error || "Loading invoice..."}</p>
      </main>
    );
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        {data.settings && <CompanyLogoMark logoUrl={data.settings.logoUrl} companyName={data.settings.companyName} size={34} />}
        <div>
          <div className={styles.eyebrow}>SAVED GST INVOICE</div>
          <h1>{data.invoice.invoiceNumber}</h1>
          <p>
            {data.invoice.customer?.name ||
              data.invoice.customerName ||
              "Walk-in customer"}
          </p>
        </div>
      </header>
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}
      <InvoicePaymentPanel invoiceId={id} />
      <section className={styles.card}>
        <h2>Invoice items</h2>
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>HSN</th>
                <th>Quantity</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.invoice.items?.map((item, index) => (
                <tr key={index}>
                  <td>{item.productName}</td>
                  <td>{item.hsnCode}</td>
                  <td>{item.quantity}</td>
                  <td>{money(item.rate)}</td>
                  <td>{money(item.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button
          disabled={!data.settings}
          onClick={() => {
            try {
              if (data.settings) openInvoicePdf(data.invoice, data.settings);
            } catch (e) {
              setError(e instanceof Error ? e.message : "PDF failed.");
            }
          }}
        >
          Open GST invoice PDF
        </Button>
        {!data.settings && (
          <p>
            Company settings are unavailable. PDF generation requires company
            details.
          </p>
        )}
      </section>
    </main>
  );
}
