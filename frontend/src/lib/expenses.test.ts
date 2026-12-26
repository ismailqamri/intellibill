import { test } from "node:test";
import assert from "node:assert/strict";
import { expenseDay, filterExpenses, summarizeExpenses, type Expense } from "./expenses.ts";

const records: Expense[] = [
  { _id: "1", title: "Fuel invoice", category: "Fuel", paymentMethod: "cash", amount: 25.10, createdAt: "2026-11-30T19:00:00Z" },
  { _id: "2", title: "Office rent", category: "Rent", paymentMethod: "upi", amount: 100.20, createdAt: "2026-12-02T00:00:00Z" },
  { _id: "3", title: "Old fuel bill", category: "Fuel", paymentMethod: "bank", amount: 2.05, createdAt: "2026-11-28T00:00:00Z" },
  { _id: "4", title: "Office supply", category: "Other", paymentMethod: "card", amount: 20, createdAt: "2026-12-02T01:00:00Z" },
];
const defaults = { search: "", from: "", to: "", category: "", method: "" };

test("combines title, category, payment method and inclusive business dates", () => {
  assert.equal(expenseDay(records[0].createdAt), "2026-12-01");
  assert.deepEqual(filterExpenses(records, { ...defaults, search: " FUEL ", category: "Fuel", method: "cash", from: "2026-12-01", to: "2026-12-01" }).map(expense => expense._id), ["1"]);
  assert.deepEqual(filterExpenses(records, { ...defaults, from: "2026-12-02", to: "2026-12-02" }).map(expense => expense._id), ["2", "4"]);
});

test("totals use the filtered records, paise precision and the local month", () => {
  const now = new Date("2026-12-02T00:00:00Z");
  assert.deepEqual(summarizeExpenses(records, now), { total: 147.35, thisMonth: 145.30, cash: 25.10, bankUpi: 102.25 });
  const partial = filterExpenses(records, { ...defaults, search: "fuel" });
  assert.deepEqual(summarizeExpenses(partial, now), { total: 27.15, thisMonth: 25.10, cash: 25.10, bankUpi: 2.05 });
  assert.deepEqual(summarizeExpenses([], now), { total: 0, thisMonth: 0, cash: 0, bankUpi: 0 });
});
