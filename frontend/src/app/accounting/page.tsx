"use client";

import directory from "@/components/directory.module.css";
import { FinanceCell, MetricCard } from "@/components/FinancialDisplay";
import styles from "@/components/financial.module.css";
import { ArrowDownLeft, ArrowUpRight, CreditCard, Landmark, List, Plus, ReceiptText, Smartphone, Wallet } from "lucide-react";
import AddExpenseModal from "@/components/expenses/AddExpenseModal";
import { fetchExpenses } from "@/lib/expenseApi";
import { expensePaymentMethods as paymentMethods, type Expense } from "@/lib/expenses";
import { useInvoicePaymentRefresh } from "@/lib/invoicePaymentRefresh";
import { usePurchasePaymentRefresh } from "@/lib/purchasePaymentRefresh";
import { useHasPermission } from "@/lib/usePermission";
import { FormEvent, useEffect, useMemo, useState } from "react";

type BalanceData = {
  cash: number;
  upi: number;
  bank: number;
  card: number;
  total: number;
};

type LedgerEntry = {
  _id: string;
  type: "CREDIT" | "DEBIT" | "ADJUSTMENT";
  amount: number;
  paymentMethod: "cash" | "upi" | "bank" | "card" | "cheque" | "non_cash";
  paymentDate?: string;
  reference?: string;
  source: string;
  sourceId?: string;
  description?: string;
  createdAt: string;
};

type OpeningBalance = {
  _id: string;
  cash: number;
  upi: number;
  bank: number;
  openingDate: string;
};

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

function formatCurrency(value: number) {
  return currency.format(Number(value) || 0);
}

function formatDate(value: string) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "-";

  return dateFormatter.format(date);
}

function getToken() {
  if (typeof window === "undefined") return "";

  return localStorage.getItem("token") || "";
}

async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token
        ? {
            Authorization: `Bearer ${token}`,
          }
        : {}),
      ...(options.headers || {}),
    },
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Something went wrong");
  }

  return data;
}

export default function AccountingPage() {
  const canEditOpeningBalance = useHasPermission("accounting:opening_balance");
  const [balances, setBalances] = useState<BalanceData>({
    cash: 0,
    upi: 0,
    bank: 0,
    card: 0,
    total: 0,
  });

  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [openingBalance, setOpeningBalance] =
    useState<OpeningBalance | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showOpeningModal, setShowOpeningModal] = useState(false);

  const [savingOpening, setSavingOpening] = useState(false);

  const [ledgerFilter, setLedgerFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");

  const [openingForm, setOpeningForm] = useState({
    cash: "",
    upi: "",
    bank: "",
  });

  const loadAccountingData = async () => {
    try {
      setLoading(true);
      setError("");

      const [summaryData, ledgerData, expenseData, openingData] =
        await Promise.all([
          apiRequest<{ success: boolean; balances: BalanceData }>(
            "/ledger/summary"
          ),
          apiRequest<{
            success: boolean;
            count: number;
            entries: LedgerEntry[];
          }>("/ledger"),
          fetchExpenses(),
          apiRequest<{
            success: boolean;
            openingBalance: OpeningBalance | null;
          }>("/opening-balance"),
        ]);

      setBalances(
        summaryData.balances || {
          cash: 0,
          upi: 0,
          bank: 0,
          card: 0,
          total: 0,
        }
      );

      setLedgerEntries(ledgerData.entries || []);
      setExpenses(expenseData);
      setOpeningBalance(openingData.openingBalance || null);

      if (openingData.openingBalance) {
        setOpeningForm({
          cash: String(openingData.openingBalance.cash || ""),
          upi: String(openingData.openingBalance.upi || ""),
          bank: String(openingData.openingBalance.bank || ""),
        });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load accounting data"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadAccountingData(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  usePurchasePaymentRefresh(() => { void loadAccountingData(); });
  useInvoicePaymentRefresh(() => { void loadAccountingData(); });

  const filteredLedgerEntries = useMemo(() => {
    return ledgerEntries.filter((entry) => {
      const typeMatch =
        ledgerFilter === "ALL" || entry.type === ledgerFilter;

      const paymentMatch =
        paymentFilter === "ALL" ||
        entry.paymentMethod === paymentFilter || (paymentFilter === "bank" && entry.paymentMethod === "cheque");

      return typeMatch && paymentMatch;
    });
  }, [ledgerEntries, ledgerFilter, paymentFilter]);

  const totalCredits = useMemo(
    () =>
      ledgerEntries
        .filter((entry) => entry.type === "CREDIT")
        .reduce((sum, entry) => sum + Number(entry.amount || 0), 0),
    [ledgerEntries]
  );

  const totalDebits = useMemo(
    () =>
      ledgerEntries
        .filter((entry) => entry.type === "DEBIT")
        .reduce((sum, entry) => sum + Number(entry.amount || 0), 0),
    [ledgerEntries]
  );

  const recentExpenses = useMemo(
    () => expenses.slice(0, 6),
    [expenses]
  );

  const handleOpeningSubmit = async (event: FormEvent) => {
    event.preventDefault();

    const cash = Number(openingForm.cash) || 0;
    const upi = Number(openingForm.upi) || 0;
    const bank = Number(openingForm.bank) || 0;

    if (cash < 0 || upi < 0 || bank < 0) {
      alert("Opening balances cannot be negative.");
      return;
    }

    if (cash === 0 && upi === 0 && bank === 0) {
      alert("Enter at least one opening balance.");
      return;
    }

    try {
      setSavingOpening(true);

      await apiRequest("/opening-balance", {
        method: "POST",
        body: JSON.stringify({
          cash,
          upi,
          bank,
        }),
      });

      setShowOpeningModal(false);

      await loadAccountingData();
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : "Failed to save opening balance"
      );
    } finally {
      setSavingOpening(false);
    }
  };

  const balanceCards = [
    { label: "Cash Balance", value: balances.cash, icon: Wallet },
    { label: "UPI Balance", value: balances.upi, icon: Smartphone },
    { label: "Bank Balance", value: balances.bank, icon: Landmark },
    { label: "Card Balance", value: balances.card, icon: CreditCard },
  ];
  const summaryCards = [
    { label: "Total Credits", value: formatCurrency(totalCredits), icon: ArrowDownLeft },
    { label: "Total Debits", value: formatCurrency(totalDebits), icon: ArrowUpRight },
    { label: "Ledger Entries", value: ledgerEntries.length, icon: List },
    { label: "Expenses", value: expenses.length, icon: ReceiptText },
  ];

  return (
    <main className={directory.page}>
      <header className="ib-hero">
        <div>
          <div className="ib-hello">FINANCIAL MANAGEMENT</div>
          <h1>Accounting</h1>
          <p>Track business balances, expenses, and financial transactions from one place.</p>
        </div>

        <div className={styles.controls}>
          {canEditOpeningBalance && (
            <button
              type="button"
              className={styles.button}
              onClick={() => setShowOpeningModal(true)}
            >
              Opening Balance
            </button>
          )}
          <button
            type="button"
            className="ib-btn-primary"
            onClick={() => setShowExpenseModal(true)}
          >
            <Plus size={16} aria-hidden="true" />
            Add Expense
          </button>
        </div>
      </header>

      {error && (
        <div className="ib-error" role="alert">
          <div className={styles.controls}>
            <strong>Unable to load accounting data.</strong>
            <span>{error}</span>
            <button type="button" className={styles.button} onClick={loadAccountingData}>Retry</button>
          </div>
        </div>
      )}

      <section className={`ib-kpis ${directory.stats} ${styles.five}`} aria-label="Account balances" aria-busy={loading}>
        {balanceCards.map(({ label, value, icon }) => (
          <MetricCard key={label} label={label} value={loading ? "—" : formatCurrency(value)} icon={icon} />
        ))}
        <MetricCard label="Total Balance" value={loading ? "—" : formatCurrency(balances.total)} icon={Wallet} featured />
      </section>

      <section className={`ib-kpis ${directory.stats} ${styles.compact}`} aria-label="Transaction summary" aria-busy={loading}>
        {summaryCards.map(({ label, value, icon }) => (
          <MetricCard key={label} label={label} value={loading ? "—" : value} icon={icon} />
        ))}
      </section>

      <section className={`ib-card ${directory.directory} ${styles.section}`}>
        <div className={`ib-card-head ${styles.heading}`}>
          <div>
            <p className={styles.eyebrow}>
              TRANSACTION HISTORY
            </p>
            <h2 id="ledger-title">Ledger</h2>
          </div>

          <div className={styles.filters}>
            <label>
              Transaction type
              <select value={ledgerFilter} onChange={(event) => setLedgerFilter(event.target.value)}>
                <option value="ALL">All Types</option>
                <option value="CREDIT">Credit</option>
                <option value="DEBIT">Debit</option>
                <option value="ADJUSTMENT">Non-cash adjustment</option>
              </select>
            </label>

            <label>
              Payment method
              <select value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)}>
                <option value="ALL">All Methods</option>
                <option value="non_cash">Non-cash</option>
                {paymentMethods.map((method) => (
                  <option key={method.value} value={method.value}>{method.label}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className={directory.tableWrap}>
          <table className={`${directory.table} ${styles.table}`} role="table" aria-labelledby="ledger-title">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Date</th>
                <th scope="col" role="columnheader">Source</th>
                <th scope="col" role="columnheader" className={styles.wide}>Description</th>
                <th scope="col" role="columnheader">Method</th>
                <th scope="col" role="columnheader">Type</th>
                <th scope="col" role="columnheader" className={`${directory.number} ${styles.amount}`}>
                  Amount
                </th>
              </tr>
            </thead>

            <tbody role="rowgroup">
              {loading ? (
                <tr role="row">
                  <td
                    colSpan={6}
                    className={styles.message} role="cell"
                  >
                    Loading ledger...
                  </td>
                </tr>
              ) : filteredLedgerEntries.length === 0 ? (
                <tr role="row">
                  <td
                    colSpan={6}
                    className={styles.message} role="cell"
                  >
                    No ledger entries found.
                  </td>
                </tr>
              ) : (
                filteredLedgerEntries.map((entry) => (
                  <tr role="row" key={entry._id}>
                    <FinanceCell label="Date">{formatDate(entry.paymentDate || entry.createdAt)}</FinanceCell>

                    <FinanceCell label="Source">
                      <strong>{entry.source}</strong>
                    </FinanceCell>

                    <FinanceCell label="Description" className={styles.fullCell}>
                      <span className={directory.muted}>
                        {entry.description || "-"}
                      </span>
                    </FinanceCell>

                    <FinanceCell label="Method">
                      <span className={styles.badge}>
                        {entry.type === "ADJUSTMENT" ? "NON-CASH" : entry.paymentMethod.toUpperCase()}
                      </span>
                    </FinanceCell>

                    <FinanceCell label="Type">
                      <span
                        className={`${styles.badge} ${entry.type === "ADJUSTMENT" ? styles.warn : entry.type === "CREDIT" ? styles.good : styles.bad}`}
                      >
                        {entry.type === "ADJUSTMENT" ? "NON-CASH ADJUSTMENT" : entry.type}
                      </span>
                    </FinanceCell>

                    <FinanceCell label="Amount" numeric>
                      <strong
                        className={
                          entry.type === "ADJUSTMENT" ? styles.warn : entry.type === "CREDIT" ? styles.good : styles.bad
                        }
                      >
                        {entry.type === "ADJUSTMENT" ? "" : entry.type === "CREDIT" ? "+" : "-"}
                        {formatCurrency(entry.amount)}
                      </strong>
                    </FinanceCell>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`ib-card ${directory.directory} ${styles.section}`}>
        <div className={`ib-card-head ${styles.heading}`}>
          <div>
            <p className={styles.eyebrow}>
              BUSINESS EXPENSES
            </p>
            <h2 id="recent-expenses-title">Recent Expenses</h2>
          </div>

          <button
            type="button"
            className={styles.button}
            onClick={() => setShowExpenseModal(true)}
          >
            + Add Expense
          </button>
        </div>

        <div className={directory.tableWrap}>
          <table className={`${directory.table} ${styles.table}`} role="table" aria-labelledby="recent-expenses-title">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Date</th>
                <th scope="col" role="columnheader" className={styles.wide}>Expense</th>
                <th scope="col" role="columnheader">Category</th>
                <th scope="col" role="columnheader">Payment Method</th>
                <th scope="col" role="columnheader">Withdrawn By</th>
                <th scope="col" role="columnheader" className={`${directory.number} ${styles.amount}`}>
                  Amount
                </th>
              </tr>
            </thead>

            <tbody role="rowgroup">
              {loading ? (
                <tr role="row">
                  <td
                    colSpan={6}
                    className={styles.message} role="cell"
                  >
                    Loading expenses...
                  </td>
                </tr>
              ) : recentExpenses.length === 0 ? (
                <tr role="row">
                  <td
                    colSpan={6}
                    className={styles.message} role="cell"
                  >
                    No expenses recorded yet.
                  </td>
                </tr>
              ) : (
                recentExpenses.map((expense) => (
                  <tr role="row" key={expense._id}>
                    <FinanceCell label="Date">{formatDate(expense.createdAt)}</FinanceCell>

                    <FinanceCell label="Expense" className={styles.fullCell}>
                      <div className={directory.cellStack}>
                        <strong>{expense.title}</strong>
                        {expense.notes && <span className={directory.muted}>{expense.notes}</span>}
                      </div>
                    </FinanceCell>

                    <FinanceCell label="Category">{expense.category}</FinanceCell>

                    <FinanceCell label="Payment Method">
                      <span className={styles.badge}>
                        {expense.paymentMethod.toUpperCase()}
                      </span>
                    </FinanceCell>

                    <FinanceCell label="Withdrawn By">{expense.withdrawnBy || "-"}</FinanceCell>

                    <FinanceCell label="Amount" numeric>
                      <strong className={styles.bad}>
                        -{formatCurrency(expense.amount)}
                      </strong>
                    </FinanceCell>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`ib-card ${directory.directory} ${styles.section}`}>
        <div className={`ib-card-head ${styles.heading}`}>
          <div>
            <p className={styles.eyebrow}>
              STARTING POSITION
            </p>

            <h2>Opening Balance</h2>

            {openingBalance ? (
              <p>
                Opening balance was configured on{" "}
                <strong>
                  {formatDate(openingBalance.openingDate)}
                </strong>
                .
              </p>
            ) : (
              <p>
                No opening balance has been configured yet.
              </p>
            )}
          </div>

          {openingBalance ? (
            <div className="accounting-opening-values">
              <span>
                Cash
                <strong>
                  {formatCurrency(openingBalance.cash)}
                </strong>
              </span>

              <span>
                UPI
                <strong>
                  {formatCurrency(openingBalance.upi)}
                </strong>
              </span>

              <span>
                Bank
                <strong>
                  {formatCurrency(openingBalance.bank)}
                </strong>
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="ib-btn-primary"
              onClick={() => setShowOpeningModal(true)}
            >
              Set Opening Balance
            </button>
          )}
        </div>
      </section>

      {showExpenseModal && (
        <AddExpenseModal
          onClose={() => setShowExpenseModal(false)}
          onSaved={() => {
            setShowExpenseModal(false);
            void loadAccountingData();
          }}
        />
      )}

      {showOpeningModal && (
        <div
          className="accounting-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowOpeningModal(false);
            }
          }}
        >
          <div className="accounting-modal accounting-opening-modal" role="dialog" aria-modal="true" aria-labelledby="opening-balance-title">
            <div className="accounting-modal-header">
              <div>
                <p className="accounting-section-kicker">
                  STARTING POSITION
                </p>
                <h2 id="opening-balance-title">Opening Balance</h2>
              </div>

              <button
                type="button"
                className="accounting-modal-close"
                aria-label="Close opening balance"
                onClick={() => setShowOpeningModal(false)}
              >
                ×
              </button>
            </div>

            {openingBalance ? (
              <div className="accounting-existing-opening">
                <p>
                  An opening balance has already been configured.
                </p>

                <div className="accounting-opening-values accounting-opening-modal-values">
                  <span>
                    Cash
                    <strong>
                      {formatCurrency(openingBalance.cash)}
                    </strong>
                  </span>

                  <span>
                    UPI
                    <strong>
                      {formatCurrency(openingBalance.upi)}
                    </strong>
                  </span>

                  <span>
                    Bank
                    <strong>
                      {formatCurrency(openingBalance.bank)}
                    </strong>
                  </span>
                </div>

                <p className="accounting-warning-text">
                  The backend allows only one opening balance.
                </p>

                <div className="accounting-modal-actions">
                  <button
                    type="button"
                    className="accounting-btn accounting-btn-secondary"
                    onClick={() => setShowOpeningModal(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleOpeningSubmit}>
                <p className="accounting-form-help">
                  Enter the balances available when you started
                  using IntelliBill. These amounts will be added to
                  the ledger as opening credits.
                </p>

                <div className="accounting-form-grid accounting-opening-form-grid">
                  <label>
                    <span>Opening Cash</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={openingForm.cash}
                      onChange={(event) =>
                        setOpeningForm((current) => ({
                          ...current,
                          cash: event.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  </label>

                  <label>
                    <span>Opening UPI</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={openingForm.upi}
                      onChange={(event) =>
                        setOpeningForm((current) => ({
                          ...current,
                          upi: event.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  </label>

                  <label>
                    <span>Opening Bank</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={openingForm.bank}
                      onChange={(event) =>
                        setOpeningForm((current) => ({
                          ...current,
                          bank: event.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  </label>
                </div>

                <div className="accounting-modal-actions">
                  <button
                    type="button"
                    className="accounting-btn accounting-btn-secondary"
                    onClick={() => setShowOpeningModal(false)}
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    className="accounting-btn accounting-btn-primary"
                    disabled={savingOpening}
                  >
                    {savingOpening
                      ? "Saving..."
                      : "Save Opening Balance"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </main>
  );
}