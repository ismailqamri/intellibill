"use client";
import DateField from "@/components/DateField";


import { useEffect, useMemo, useRef, useState } from "react";
import AddExpenseModal from "@/components/expenses/AddExpenseModal";
import RowActionMenu from "@/components/RowActionMenu";
import { fetchExpenses } from "@/lib/expenseApi";
import {
  expenseCategories, expensePaymentMethods, filterExpenses, summarizeExpenses,
  type Expense, type ExpenseFilters,
} from "@/lib/expenses";
import styles from "../sales/sales-history.module.css";
import expenseStyles from "./expenses.module.css";

const defaults: ExpenseFilters = { search: "", from: "", to: "", category: "", method: "" };
const pageSize = 20;
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dates = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
});
const money = (amount: number) => currency.format(amount);
const date = (timestamp: string) => Number.isFinite(Date.parse(timestamp)) ? dates.format(new Date(timestamp)) : "—";
const methodLabel = (value: Expense["paymentMethod"]) =>
  expensePaymentMethods.find(method => method.value === value)?.label ?? value;

function ExpenseDetails({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className={expenseStyles.detail} aria-labelledby="expense-detail-title" onClose={onClose}>
      <div className="accounting-modal-header">
        <h2 id="expense-detail-title">{expense.title}</h2>
        <button type="button" className="accounting-modal-close" aria-label="Close expense details"
          onClick={() => dialog.current?.close()}>×</button>
      </div>
      <dl className={expenseStyles.fields}>
        <div><dt>Expense Date</dt><dd>{date(expense.createdAt)}</dd></div>
        <div><dt>Amount</dt><dd>{money(expense.amount)}</dd></div>
        <div><dt>Category</dt><dd>{expense.category}</dd></div>
        <div><dt>Payment Method</dt><dd>{methodLabel(expense.paymentMethod)}</dd></div>
        <div><dt>Withdrawn By</dt><dd>{expense.withdrawnBy || "—"}</dd></div>
        <div><dt>Notes</dt><dd>{expense.notes || "—"}</dd></div>
      </dl>
    </dialog>
  );
}

export default function ExpensesPage() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [filters, setFilters] = useState(defaults);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [detail, setDetail] = useState<Expense | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetchExpenses(controller.signal)
      .then(data => { if (!controller.signal.aborted) setExpenses(data); })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load expenses.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  const filtered = useMemo(() => filterExpenses(expenses, filters), [expenses, filters]);
  const summary = summarizeExpenses(filtered);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const hasFilters = Object.values(filters).some(value => value.trim());
  const cards = [
    { label: "Total Expenses", value: summary.total },
    { label: "This Month", value: summary.thisMonth },
    { label: "Cash Expenses", value: summary.cash },
    { label: "Bank/UPI Expenses", value: summary.bankUpi },
  ];

  function setFilter(key: keyof ExpenseFilters, value: string) {
    setFilters(previous => ({ ...previous, [key]: value }));
    setPage(1);
  }

  function reload() {
    setLoading(true);
    setError("");
    setRefresh(value => value + 1);
  }

  return (
    <>
      <main className={styles.page}>
        <header className={`${styles.header} ${expenseStyles.header}`}>
          <div><h1>Expenses</h1><p>Record expenses and review your expense history.</p></div>
          <button type="button" className="accounting-btn accounting-btn-primary" onClick={() => {
            setNotice("");
            setShowAdd(true);
          }}>+ Add Expense</button>
        </header>

        {notice && <p role="status">{notice}</p>}
        {error && <p className={styles.error} role="alert">{error} <button onClick={reload}>Retry</button></p>}

        <p className={expenseStyles.scope}>
          {hasFilters ? "Totals reflect the current filters." : "Totals cover all your recorded expenses."}
        </p>
        <section className={styles.summary} aria-label="Expense summary" aria-busy={loading}>
          {cards.map(({ label, value }) => (
            <div className={styles.card} key={label}>
              <span>{label}</span>
              <strong>{loading || error || invalidRange ? "—" : money(value)}</strong>
            </div>
          ))}
        </section>

        <section className={styles.panel} aria-label="Expense history">
          <div className={styles.filters}>
            <label className={styles.search}>Search expense titles
              <input type="search" value={filters.search} onChange={event => setFilter("search", event.target.value)} />
            </label>
            <label>From date
              <DateField label="from" value={filters.from} max={filters.to || undefined} onChange={value => setFilter("from", value)} />
            </label>
            <label>To date
              <DateField label="to" value={filters.to} min={filters.from || undefined} onChange={value => setFilter("to", value)} />
            </label>
            <label><span id="expense-category-label">Category</span>
              <select aria-labelledby="expense-category-label" value={filters.category} onChange={event => setFilter("category", event.target.value)}>
                <option value="">All categories</option>
                {expenseCategories.map(category => <option key={category}>{category}</option>)}
              </select>
            </label>
            <label><span id="expense-method-label">Payment method</span>
              <select aria-labelledby="expense-method-label" value={filters.method} onChange={event => setFilter("method", event.target.value)}>
                <option value="">All methods</option>
                {expensePaymentMethods.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button onClick={() => { setFilters(defaults); setPage(1); }}>Clear filters</button>
          </div>

          {!loading && !error && !invalidRange && (
            <p className={styles.caption} role="status">{filtered.length} {filtered.length === 1 ? "expense" : "expenses"}</p>
          )}
          <div className={styles.tableWrap}>
            <table>
              <caption className={styles.srOnly}>Expense history</caption>
              <thead><tr>
                {["Expense Date", "Expense Title", "Category", "Payment Method", "Withdrawn By", "Notes", "Amount", "Actions"]
                  .map(label => <th scope="col" key={label}>{label}</th>)}
              </tr></thead>
              <tbody>
                {loading || error || invalidRange || !rows.length ? (
                  <tr><td colSpan={8}>
                    {loading ? "Loading expenses…" : error ? "Expense history is unavailable."
                      : invalidRange ? "Choose a from date on or before the to date."
                        : hasFilters ? "No expenses match these filters." : "No expenses are available for your account yet."}
                  </td></tr>
                ) : rows.map(expense => (
                  <tr key={expense._id}>
                    <td>{date(expense.createdAt)}</td><td>{expense.title}</td><td>{expense.category}</td>
                    <td>{methodLabel(expense.paymentMethod)}</td><td>{expense.withdrawnBy || "—"}</td>
                    <td className={expenseStyles.notes}>{expense.notes || "—"}</td><td>{money(expense.amount)}</td>
                    <td>
                      <RowActionMenu
                        label={`Actions for expense ${expense.title}`}
                        actions={[{ label: "View details", onSelect: () => setDetail(expense) }]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loading && !error && pageCount > 1 && (
            <nav className={styles.pagination} aria-label="Expense pagination">
              <span>Page {currentPage} of {pageCount}</span>
              <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <button disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
            </nav>
          )}
        </section>
      </main>
      {showAdd && <AddExpenseModal onClose={() => setShowAdd(false)} onSaved={() => {
        setShowAdd(false);
        setNotice("Expense saved.");
        reload();
      }} />}
      {detail && <ExpenseDetails expense={detail} onClose={() => setDetail(null)} />}
    </>
  );
}
