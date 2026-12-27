import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeReceivables, summarizeCreditBills, customerName, filterInvoices, summarizeInvoices } from "./salesHistory.ts";
const invoices = [
  { _id: "1", invoiceNumber: "12/2026", customer: { name: "Alice" }, invoiceDate: "2026-12-01T12:00:00", grandTotal: 118, paidAmount: 118, balanceAmount: 0, paymentStatus: "PAID" },
  { _id: "2", invoiceNumber: "13/2026", customerName: "Walk-in Bob", invoiceDate: "2026-12-23T23:59:59", grandTotal: 200, paidAmount: 50, balanceAmount: 150, paymentStatus: "PARTIAL" },
  { _id: "3", invoiceNumber: "14/2026", customer: null, createdAt: "2026-11-30T12:00:00", grandTotal: 50, paymentStatus: "PENDING" },
];
const empty = { search: "", from: "", to: "", status: "" };
test("search matches invoice numbers, populated customers and walk-in names without case sensitivity", () => {
  for (const [search, id] of [["12/2026", "1"], [" ALICE ", "1"], ["bob", "2"]]) {
    assert.deepEqual(filterInvoices(invoices, { ...empty, search }).map(i => i._id), [id]);
  }
  assert.equal(customerName(invoices[2]), "Walk-in customer");
});
test("date filters include both full boundary days and combine with payment status and search", () => {
  const range = { ...empty, from: "2026-12-01", to: "2026-12-23" };
  assert.deepEqual(filterInvoices(invoices, range).map(i => i._id), ["1", "2"]);
  assert.deepEqual(filterInvoices(invoices, { ...range, status: "PARTIAL", search: "Bob" }).map(i => i._id), ["2"]);
  assert.deepEqual(filterInvoices(invoices, { ...range, from: "2026-12-24" }), []);
  assert.deepEqual(filterInvoices([{ _id: "missing-date" }], range), []);
});
test("summary uses stored invoice totals and includes partial payments across every matching invoice", () => {
  assert.deepEqual(summarizeInvoices(invoices), { sales: 368, paid: 168, pending: 200, count: 3 });
  assert.deepEqual(summarizeInvoices(filterInvoices(invoices, { ...empty, status: "PARTIAL" })), { sales: 200, paid: 50, pending: 150, count: 1 });
  assert.deepEqual(summarizeInvoices([]), { sales: 0, paid: 0, pending: 0, count: 0 });
});

test("settled customer invoices count only actual received money in summary cards", () => {
  const settled = { _id: "customer-settled", grandTotal: 3487, paidAmount: 3400, balanceAmount: 0, paymentStatus: "SETTLED" };
  assert.deepEqual(summarizeInvoices([settled]), { sales: 3487, paid: 3400, pending: 0, count: 1 });
  assert.equal(filterInvoices([settled], { search: "", from: "", to: "", status: "SETTLED" }).length, 1);
});

test("credit and sales share pending, partial and closed invoices but exclude immediate sales from credit history", () => {
  const pending = { ...invoices[2], balanceAmount: 50 };
  const paid = { ...invoices[0], _id: "later", payments: [{ amount: 118, method: "bank", requestId: "later" }] };
  const settled = { ...paid, _id: "final", paymentStatus: "SETTLED", paidAmount: 100, payments: [] };
  const rows = [pending, invoices[1], paid, settled, invoices[0], { ...pending, status: "CANCELLED" }];
  const open = { ...empty, status: "OUTSTANDING" };
  assert.deepEqual(filterInvoices(rows, empty), rows);
  assert.deepEqual(filterInvoices(rows, open, true), rows.slice(0, 2));
  assert.deepEqual(filterInvoices(rows, empty, true), rows.slice(0, 4));
  assert.deepEqual(filterInvoices(rows, { ...empty, status: "PAID" }, true), [paid]);
  assert.deepEqual(filterInvoices(rows, { ...open, search: "bob", from: "2026-12-23", to: "2026-12-23" }, true), [invoices[1]]);
});

test("credit cards sum remaining paise only, excluding missing and current due dates from overdue", () => {
  const rows = [
    { ...invoices[1], balanceAmount: 10.10, dueDate: "2026-12-22" },
    { ...invoices[1], balanceAmount: 20.20, dueDate: "2026-12-23" },
    { ...invoices[1], balanceAmount: 1 },
    { ...invoices[0], dueDate: "2026-11-01" },
  ];
  assert.deepEqual(summarizeCreditBills(rows, new Date(2026, 11, 23)), { count: 4, outstanding: 31.30, overdue: 10.10 });
});

test("credit cards reflect the outstanding and historical filters", () => {
  const rows = [
    { ...invoices[1], dueDate: "2026-12-22" },
    { ...invoices[0], paymentStatus: "SETTLED", paidAmount: 100, dueDate: "2026-12-22" },
  ];
  const today = new Date(2026, 11, 23);
  const outstanding = filterInvoices(rows, { ...empty, status: "OUTSTANDING" }, true);
  const allStatuses = filterInvoices(rows, empty, true);
  const noMatches = filterInvoices(rows, { ...empty, search: "no matching invoice" }, true);

  assert.deepEqual(summarizeCreditBills(outstanding, today), { count: 1, outstanding: 150, overdue: 150 });
  assert.deepEqual(summarizeCreditBills(allStatuses, today), { count: 2, outstanding: 150, overdue: 150 });
  assert.deepEqual(summarizeCreditBills(noMatches, today), { count: 0, outstanding: 0, overdue: 0 });
});

test("receivables group open invoice balances and use the Kolkata business date for overdue bills", () => {
  const customer = { _id: "alice", name: "Alice" };
  const now = new Date("2026-12-22T19:00:00Z"); // December 23 in Kolkata.
  const summary = summarizeReceivables([
    { _id: "pending", customer, grandTotal: 100.10, balanceAmount: 100.10, paymentStatus: "PENDING", dueDate: "2026-12-22" },
    { _id: "partial", customer, customerName: "Old customer name", grandTotal: 200, balanceAmount: 10.20, paymentStatus: "PARTIAL", dueDate: "2026-12-23" },
    { _id: "walk-in", balanceAmount: 20, paymentStatus: "PENDING", dueDate: "invalid" },
    { _id: "no-due-date", customer: { _id: "charlie" }, balanceAmount: 5, paymentStatus: "PENDING" },
    { _id: "paid", customerName: "Paid customer", grandTotal: 100, paidAmount: 100, balanceAmount: 0, paymentStatus: "PAID", dueDate: "2026-12-22" },
    { _id: "settled", customerName: "Settled customer", grandTotal: 100, paidAmount: 80, balanceAmount: 0, paymentStatus: "SETTLED", dueDate: "2026-12-22" },
    { _id: "cancelled", balanceAmount: 100, paymentStatus: "PENDING", status: "CANCELLED", dueDate: "2026-12-22" },
  ], now);
  assert.deepEqual(summary, {
    totalOutstanding: 135.30,
    creditBills: 4,
    overdueBills: 1,
    partiallyPaid: 1,
    customers: [
      { key: "customer:alice", name: "Alice", outstanding: 110.30 },
      { key: "invoice:walk-in", name: "Walk-in customer", outstanding: 20 },
      { key: "customer:charlie", name: "Unnamed customer", outstanding: 5 },
    ],
  });
});

test("the top five customer rows do not limit receivables metrics", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({
    _id: String(i), customer: { _id: String(i), name: "Shared name" },
    balanceAmount: i + 1, paymentStatus: "PENDING",
  }));
  const summary = summarizeReceivables(rows);
  assert.equal(summary.totalOutstanding, 21);
  assert.equal(summary.creditBills, 6);
  assert.deepEqual(summary.customers.map(c => c.outstanding), [6, 5, 4, 3, 2]);
});
