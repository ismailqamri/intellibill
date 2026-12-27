"use client";
import { useState, useEffect } from "react";
import { getAuthToken } from "@/lib/auth";

export type Tax = {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
};
export type Line = Tax & { label: string; count?: number };
export type Report = {
  counts: {
    invoices: number;
    bills: number;
    salesReturns: number;
    purchaseReturns: number;
  };
  sales: Tax;
  salesReturns: Tax;
  outward: Tax;
  purchases: Tax;
  purchaseReturns: Tax;
  inward: Tax;
  provisional: Tax;
  buyers: Line[];
  locations: Line[];
  hsn: Line[];
  balance: number;
  payable: number;
  issueCount: number;
  issues: { kind: string; document: string; message: string }[];
};
export type Period = { from: string; to: string };
const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
export function currentPeriod(): Period {
  const to = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  return { from: to.slice(0, 8) + "01", to };
}
export function useGSTReturns(period: Period) {
  const [result, setResult] = useState<{
    period: Period;
    data?: Report;
    error?: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const token = getAuthToken();
        if (!token) throw Error("Sign in to view GST reports.");
        const response = await fetch(
          api + "/reports/gst/returns?" + new URLSearchParams(period),
          {
            signal: controller.signal,
            headers: { Authorization: "Bearer " + token },
            cache: "no-store",
          },
        );
        const body = await response.json();
        if (!response.ok || !body.report)
          throw Error(body.message || "Unable to load GST reports.");
        if (!controller.signal.aborted)
          setResult({ period, data: body.report });
      } catch (error) {
        if (!controller.signal.aborted)
          setResult({
            period,
            error:
              error instanceof Error
                ? error.message
                : "Unable to load GST reports.",
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [period]);
  return result?.period === period ? result : undefined;
}
