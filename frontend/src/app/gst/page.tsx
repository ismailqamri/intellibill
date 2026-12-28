"use client";
import DateField from "@/components/DateField";

import { useState } from "react";
import { FileText, RefreshCw } from "lucide-react";
import {
  currentPeriod,
  useGSTReturns,
  type Line,
  type Period,
  type Report,
  type Tax,
} from "@/hooks/useGSTReturns";
import s from "./page.module.css";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const amount = currency.format;
type View = "GSTR-1" | "GSTR-3B";

function Switch({
  view,
  onChange,
}: {
  view: View;
  onChange: (v: View) => void;
}) {
  return (
    <div className={s.switch} role="group" aria-label="Return type">
      {(["GSTR-1", "GSTR-3B"] as const).map((v) => (
        <button key={v} aria-pressed={view === v} onClick={() => onChange(v)}>
          {v}
        </button>
      ))}
    </div>
  );
}
function Filters({
  value,
  apply,
}: {
  value: Period;
  apply: (v: Period) => void;
}) {
  const [from,setFrom] = useState(value.from);
  const [to,setTo] = useState(value.to);
  return (
    <form
      className={s.filters}
      onSubmit={(e) => {
        e.preventDefault();
        apply({ from, to });
      }}
    >
      <label>
        From
        <DateField required label="From" value={from} max={to} onChange={setFrom} />
      </label>
      <label>
        To
        <DateField required label="To" value={to} min={from} onChange={setTo} />
      </label>
      <button>
        <RefreshCw size={15} /> Apply dates
      </button>
      <span>
        Showing {value.from} to {value.to} · IST
      </span>
    </form>
  );
}
function Cards({ values }: { values: [string, string][] }) {
  return (
    <div className={s.cards}>
      {values.map(([label, value]) => (
        <article key={label}>
          {label}
          <strong>{value}</strong>
        </article>
      ))}
    </div>
  );
}
function Table({
  title,
  rows,
  counts = false,
}: {
  title: string;
  rows: Line[];
  counts?: boolean;
}) {
  return (
    <section className={s.panel}>
      <h3>{title}</h3>
      {rows.length ? (
        <div className={s.scroll}>
          <table aria-label={title}>
            <thead>
              <tr>
                <th>Category</th>
                {counts && <th>Invoices</th>}
                <th>Taxable value</th>
                <th>CGST</th>
                <th>SGST</th>
                <th>IGST</th>
                <th>Total GST</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {counts && <td>{row.count}</td>}
                  {(["taxable", "cgst", "sgst", "igst", "total"] as const).map(
                    (key) => (
                      <td key={key}>{amount(row[key])}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No entries for these dates.</p>
      )}
    </section>
  );
}
function line(label: string, tax: Tax) {
  return { label, ...tax };
}
function Outward({ r }: { r: Report }) {
  return (
    <Table
      title="Outward supplies"
      rows={[
        line("Sales", r.sales),
        line("Sales returns (" + r.counts.salesReturns + ")", r.salesReturns),
        line("Net outward", r.outward),
      ]}
    />
  );
}
function GSTR1({ r }: { r: Report }) {
  const t = r.outward;
  if (!r.counts.invoices && !r.counts.salesReturns)
    return (
      <Message text="No reportable sales or sales returns for these dates." />
    );
  return (
    <>
      <Cards
        values={[
          ["Net taxable sales", amount(t.taxable)],
          ["Invoices", String(r.counts.invoices)],
          ["CGST", amount(t.cgst)],
          ["SGST", amount(t.sgst)],
          ["IGST", amount(t.igst)],
        ]}
      />
      <Outward r={r} />
      <Table title="Customer registration" rows={r.buyers} counts />
      <Table title="Supply type" rows={r.locations} counts />
      <Table title="HSN summary" rows={r.hsn} />
      <p>
        Counts include original invoices only. Values include returns recorded
        in the selected period. Supply type follows the recorded tax split. Zero
        tax alone cannot identify a state.
      </p>
    </>
  );
}
function GSTR3B({ r }: { r: Report }) {
  if (!Object.values(r.counts).some(Boolean))
    return (
      <Message text="No reportable sales, purchases or returns for these dates." />
    );
  return (
    <>
      <Cards
        values={[
          ["Estimated payable", amount(r.payable)],
          ["Output GST", amount(r.outward.total)],
          ["Provisional ITC", amount(r.provisional.total)],
          ["Signed balance", amount(r.balance)],
        ]}
      />
      <Outward r={r} />
      <Table
        title="Purchase tax and provisional credit"
        rows={[
          line("Purchases (" + r.counts.bills + ")", r.purchases),
          line(
            "Purchase returns (" + r.counts.purchaseReturns + ")",
            r.purchaseReturns,
          ),
          line("Net purchases", r.inward),
          line("Provisional ITC basis", r.provisional),
        ]}
      />
      <section className={s.panel}>
        <h3>How to read this estimate</h3>
        <p>
          Balance equals net output GST less provisional input tax. Estimated
          payable stops at zero. A negative balance does not establish a refund
          or carry-forward entitlement.
        </p>
        <p>
          Only purchases with a valid supplier GSTIN format and consistent
          recorded splits enter the credit estimate. Verify registration,
          GSTR-2B matching, blocked credits and reversals separately. Tax-head
          utilisation rules and prior balances are excluded.
        </p>
      </section>
    </>
  );
}
function Message({ text, error = false }: { text: string; error?: boolean }) {
  return (
    <div className={s.message} role={error ? "alert" : "status"}>
      {text}
    </div>
  );
}
function Issues({ r }: { r: Report }) {
  if (!r.issueCount) return null;
  return (
    <details className={s.review}>
      <summary>
        {r.issueCount} checks across both returns · Review before using totals
      </summary>
      {r.issues.map((i, n) => (
        <p key={n}>
          <b>
            {i.kind} {i.document}
          </b>{" "}
          · {i.message}
        </p>
      ))}
      {r.issueCount > r.issues.length && (
        <p>Showing the first 100 checks. Narrow the period to see more.</p>
      )}
    </details>
  );
}
export default function GST() {
  const [view, setView] = useState<View>("GSTR-1");
  const [period, setPeriod] = useState(currentPeriod);
  const result = useGSTReturns(period);
  return (
    <div className={s.page}>
      <header>
        <div>
          <span>
            <FileText size={16} /> Tax reports
          </span>
          <h1>GST returns</h1>
        </div>
        <Switch view={view} onChange={setView} />
      </header>
      <Filters value={period} apply={setPeriod} />
      {!result ? (
        <Message text="Preparing GST reports…" />
      ) : result.error ? (
        <Message text={result.error} error />
      ) : (
        result.data && (
          <>
            <Issues r={result.data} />
            {view === "GSTR-1" ? (
              <GSTR1 r={result.data} />
            ) : (
              <GSTR3B r={result.data} />
            )}
          </>
        )
      )}
      <footer>
        ERP working summary only. No portal submission or statutory validation.
        Registration uses current account contacts. Exports, amendments, nil and
        exempt schedules, reverse charge, cess, interest and late fees are not
        separately supported.
      </footer>
    </div>
  );
}
