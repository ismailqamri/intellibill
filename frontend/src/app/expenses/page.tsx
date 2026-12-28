"use client";
import DateField from "@/components/DateField";
import directory from "@/components/directory.module.css";
import { FinanceCell, MetricCard } from "@/components/FinancialDisplay";
import styles from "@/components/financial.module.css";
import { CalendarDays, IndianRupee, Plus, Wallet, Landmark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import AddExpenseModal from "@/components/expenses/AddExpenseModal";
import RowActionMenu from "@/components/RowActionMenu";
import { fetchExpenses } from "@/lib/expenseApi";
import {
  expenseCategories, expensePaymentMethods, filterExpenses, summarizeExpenses,
  type Expense, type ExpenseFilters,
} from "@/lib/expenses";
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
    { label: "Total Expenses", value: summary.total, icon: IndianRupee },
    { label: "This Month", value: summary.thisMonth, icon: CalendarDays },
    { label: "Cash Expenses", value: summary.cash, icon: Wallet },
    { label: "Bank/UPI Expenses", value: summary.bankUpi, icon: Landmark },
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
      <main className={directory.page}>
        <header className="ib-hero">
          <div>
            <div className="ib-hello">EXPENSE MANAGEMENT</div>
            <h1>Expenses</h1>
            <p>Record business expenses and review spending by date, category, and payment method.</p>
          </div>
          <button type="button" className="ib-btn-primary" onClick={() => {
            setNotice("");
            setShowAdd(true);
          }}>
            <Plus size={16} aria-hidden="true" />
            Add Expense
          </button>
        </header>

        {notice && <p className={expenseStyles.notice} role="status">{notice}</p>}
        {error && (
          <div className="ib-error" role="alert">
            <div className={styles.controls}>{error} <button type="button" className={styles.button} onClick={reload}>Retry</button></div>
          </div>
        )}

        <p className={expenseStyles.scope}>
          {hasFilters ? "Totals reflect the current filters." : "Totals cover all your recorded expenses."}
        </p>
        <section className={`ib-kpis ${directory.stats}`} aria-label="Expense summary" aria-busy={loading}>
          {cards.map(({ label, value, icon }) => (
            <MetricCard key={label} label={label} icon={icon} value={loading || error || invalidRange ? "—" : money(value)} />
          ))}
        </section>

        <section className={`ib-card ${directory.directory}`} aria-labelledby="expense-history">
          <div className={`ib-card-head ${styles.heading}`}>
            <div>
              <h2 id="expense-history">Expense History</h2>
              {!loading && !error && !invalidRange && (
                <p role="status">{filtered.length} {filtered.length === 1 ? "expense" : "expenses"}</p>
              )}
            </div>
          </div>
          <div className={`${styles.filters} ${expenseStyles.filters}`}>
            <label className={expenseStyles.search}>Search expense titles
              <input type="search" placeholder="Search expenses…" value={filters.search} onChange={event => setFilter("search", event.target.value)} />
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
            <button type="button" className={styles.button} onClick={() => { setFilters(defaults); setPage(1); }}>Clear Filters</button>
          </div>

          {loading || error || invalidRange || !rows.length ? (
            <div className={directory.empty} role="status">
              {loading ? "Loading expenses…" : error ? "Expense history is unavailable."
                : invalidRange ? "Choose a from date on or before the to date."
                  : hasFilters ? "No expenses match these filters." : "No expenses are available for your account yet."}
            </div>
          ) : (
            <div className={directory.tableWrap}>
              <table className={`${directory.table} ${styles.table}`} role="table" aria-labelledby="expense-history">
                <thead role="rowgroup"><tr role="row">
                  <th scope="col" role="columnheader">Expense Title</th>
                  <th scope="col" role="columnheader">Expense Date</th>
                  <th scope="col" role="columnheader">Category</th>
                  <th scope="col" role="columnheader">Payment Method</th>
                  <th scope="col" role="columnheader">Withdrawn By</th>
                  <th scope="col" role="columnheader">Notes</th>
                  <th scope="col" role="columnheader" className={directory.number}>Amount</th>
                  <th scope="col" role="columnheader" className={directory.actions}>Actions</th>
                </tr></thead>
                <tbody role="rowgroup">
                  {rows.map(expense => (
                    <tr key={expense._id} role="row">
                      <FinanceCell className={directory.identity}><strong>{expense.title}</strong></FinanceCell>
                      <FinanceCell label="Expense Date">{date(expense.createdAt)}</FinanceCell>
                      <FinanceCell label="Category">{expense.category}</FinanceCell>
                      <FinanceCell label="Payment Method"><span className={styles.badge}>{methodLabel(expense.paymentMethod)}</span></FinanceCell>
                      <FinanceCell label="Withdrawn By">{expense.withdrawnBy || "—"}</FinanceCell>
                      <FinanceCell label="Notes">{expense.notes || "—"}</FinanceCell>
                      <FinanceCell label="Amount" numeric><strong>{money(expense.amount)}</strong></FinanceCell>
                      <FinanceCell className={directory.actions}>
                        <RowActionMenu
                          label={`Actions for expense ${expense.title}`}
                          actions={[{ label: "View details", onSelect: () => setDetail(expense) }]}
                        />
                      </FinanceCell>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loading && !error && pageCount > 1 && (
            <nav className={`${styles.controls} ${expenseStyles.pagination}`} aria-label="Expense pagination">
              <span>Page {currentPage} of {pageCount}</span>
              <button type="button" className={styles.button} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <button type="button" className={styles.button} disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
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
