"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { saveExpense } from "@/lib/expenseApi";
import { expenseCategories, expensePaymentMethods as paymentMethods, type Expense } from "@/lib/expenses";

export default function AddExpenseModal({ onClose, onSaved }: {
  onClose: () => void;
  onSaved: (expense: Expense) => void;
}) {
  const headingId = useId();
  const requestId = useRef("");
  const inFlight = useRef(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const [error, setError] = useState("");
  const [expenseForm, setExpenseForm] = useState({
    title: "", category: "Other", amount: "", paymentMethod: "cash" as Expense["paymentMethod"],
    withdrawnBy: "", notes: "",
  });

  function close() {
    if (!inFlight.current) onClose();
  }

  async function handleExpenseSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const title = expenseForm.title.trim();
    const amount = Number(expenseForm.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0) {
      setError(!title ? "Expense title is required." : "Enter a valid expense amount.");
      return;
    }

    inFlight.current = true;
    setSavingExpense(true);
    setError("");
    try {
      requestId.current ||= crypto.randomUUID();
      const expense = await saveExpense({ ...expenseForm, title, amount, requestId: requestId.current });
      onSaved(expense);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save expense.");
    } finally {
      inFlight.current = false;
      setSavingExpense(false);
    }
  }

  return createPortal(
    <div
      className="accounting-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div className="accounting-modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <div className="accounting-modal-header">
          <div>
            <p className="accounting-section-kicker">
              ACCOUNTING
            </p>
            <h2 id={headingId}>Add Expense</h2>
          </div>

          <button
            type="button"
            className="accounting-modal-close" aria-label="Close Add Expense" disabled={savingExpense}
            onClick={close}
          >
            ×
          </button>
        </div>

        <form onSubmit={handleExpenseSubmit}>
          {error && <p role="alert">{error}</p>}
          <div className="accounting-form-grid">
            <label>
              <span>Expense Title</span>
              <input
                value={expenseForm.title}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
                autoFocus
                placeholder="e.g. Electricity Bill"
                required
              />
            </label>

            <label>
              <span>Category</span>
              <select
                value={expenseForm.category}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
              >
                {expenseCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Amount</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={expenseForm.amount}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    amount: event.target.value,
                  }))
                }
                placeholder="0.00"
                required
              />
            </label>

            <label>
              <span>Payment Method</span>
              <select
                value={expenseForm.paymentMethod}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    paymentMethod: event.target.value as Expense["paymentMethod"],
                  }))
                }
              >
                {paymentMethods.map((method) => (
                  <option
                    key={method.value}
                    value={method.value}
                  >
                    {method.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Withdrawn By</span>
              <input
                value={expenseForm.withdrawnBy}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    withdrawnBy: event.target.value,
                  }))
                }
                placeholder="Optional"
              />
            </label>

            <label className="accounting-form-full">
              <span>Notes</span>
              <textarea
                value={expenseForm.notes}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                placeholder="Optional notes"
                rows={3}
              />
            </label>
          </div>

          <div className="accounting-modal-actions">
            <button
              type="button"
              className="accounting-btn accounting-btn-secondary"
              onClick={close}
            >
              Cancel
            </button>

            <button
              type="submit"
              className="accounting-btn accounting-btn-primary"
              disabled={savingExpense}
            >
              {savingExpense ? "Saving..." : "Save Expense"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
