import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGlobalSearchResults } from "./globalSearch.ts";

const sampleData = {
  pages: [
    { label: "Dashboard", path: "/", keywords: ["home", "overview"] },
    { label: "New Invoice", path: "/sales/new", keywords: ["bill", "create sale"] },
    { label: "Customers", path: "/customers", keywords: ["clients", "buyers"] },
  ],
  invoices: [
    {
      _id: "inv-1",
      invoiceNumber: "INV-2026-001",
      customer: { name: "Acme Traders", phone: "9876543210" },
      grandTotal: 1500,
      paymentStatus: "PAID",
    },
    {
      _id: "inv-2",
      invoiceNumber: "INV-2026-002",
      walkInCustomer: { name: "Walk-in Rahul", phone: "9999911111" },
      grandTotal: 450,
      paymentStatus: "PENDING",
    },
  ],
  customers: [
    { _id: "cust-1", name: "Acme Traders", phone: "9876543210", gstNumber: "27ABCDE1234F1Z5" },
    { _id: "cust-2", name: "Sunrise Mart", phone: "9123456789" },
  ],
  products: [
    { _id: "prod-1", name: "Basmati Rice 25kg", sku: "RICE-25", category: "Grains", price: 2100, stock: 12 },
    { _id: "prod-2", name: "Refined Oil 1L", sku: "OIL-01", category: "Oils", price: 160, stock: 40 },
  ],
  suppliers: [
    { _id: "sup-1", name: "Kisan Agro Supplies", phone: "9000011111" },
  ],
  purchases: [
    { _id: "pur-1", billNumber: "PUR-881", supplier: { name: "Kisan Agro Supplies" }, grandTotal: 12000, paymentStatus: "PARTIAL" },
  ],
};

test("empty query shows navigation pages and recent invoices/customers", () => {
  const results = buildGlobalSearchResults({ query: "", ...sampleData });
  assert.ok(results.some((item) => item.category === "Pages" && item.href === "/sales/new"));
  assert.ok(results.some((item) => item.category === "Invoices" && item.href === "/invoices/inv-1"));
  assert.ok(results.some((item) => item.category === "Customers"));
});

test("matches invoices, customers, products, suppliers, purchases, and pages case-insensitively", () => {
  const acmeResults = buildGlobalSearchResults({ query: "acme", ...sampleData });
  assert.deepEqual(
    acmeResults.map((item) => item.id),
    ["invoice:inv-1", "customer:cust-1"]
  );
  assert.equal(acmeResults[0].href, "/invoices/inv-1");
  assert.equal(acmeResults[1].href, "/customers?q=Acme%20Traders");

  const riceResults = buildGlobalSearchResults({ query: "rice-25", ...sampleData });
  assert.deepEqual(riceResults.map((item) => item.id), ["product:prod-1"]);
  assert.equal(riceResults[0].href, "/inventory?q=Basmati%20Rice%2025kg");

  const supplierResults = buildGlobalSearchResults({ query: "kisan", ...sampleData });
  assert.deepEqual(supplierResults.map((item) => item.id), ["supplier:sup-1", "purchase:pur-1"]);

  const pageResults = buildGlobalSearchResults({ query: "create sale", ...sampleData });
  assert.deepEqual(pageResults.map((item) => item.id), ["page:/sales/new"]);
});

test("supports multi-word token matching and respects limitPerGroup", () => {
  const multiToken = buildGlobalSearchResults({ query: "rahul pending", ...sampleData });
  assert.deepEqual(multiToken.map((item) => item.id), ["invoice:inv-2"]);

  const manyCustomers = Array.from({ length: 10 }, (_, idx) => ({
    _id: `c-${idx}`,
    name: `Alpha Store ${idx}`,
  }));
  const limited = buildGlobalSearchResults({
    query: "alpha",
    customers: manyCustomers,
    limitPerGroup: 3,
  });
  assert.equal(limited.length, 3);
});
