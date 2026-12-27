const test = require("node:test");
const assert = require("node:assert/strict");
const { createReport, registration } = require("../services/gstReturns");
const { period } = require("../controllers/reports/gstReturnsController");
const gstNumber = "27AAPFU0939F1ZV";
const sale = {
  invoiceNumber: "S1",
  invoiceDate: new Date("2025-02-01"),
  customer: "c",
  party: { gstNumber },
  items: [
    { product: "a", quantity: 2, amount: 236, gstRate: 18, hsnCode: "9405" },
    { product: "b", quantity: 1, amount: 105, gstRate: 5, hsnCode: "123456" },
  ],
  taxableAmount: 300,
  cgst: 0,
  sgst: 0,
  igst: 41,
  totalTax: 41,
};
const bill = {
  billNumber: "P1",
  purchaseDate: sale.invoiceDate,
  supplier: "s",
  party: { gstNumber },
  items: [{ _id: "l1", product: "a", quantity: 2, amount: 200, gstRate: 18 }],
  taxableAmount: 200,
  cgst: 18,
  sgst: 18,
  igst: 0,
  totalTax: 36,
};
const start = new Date("2025-03-01");
const credit = {
  returnNumber: "CN1",
  createdAt: start,
  totalAmount: 118,
  items: [{ product: "a", quantity: 1 }],
};

test("GSTIN normalization, checksum, missing and invalid registrations", () => {
  assert.equal(registration("  " + gstNumber.toLowerCase() + " "), "B2B");
  assert.equal(registration("27AAPFU0939F1ZA"), "Review");
  assert.equal(registration("bad"), "Review");
  assert.equal(registration(" "), "B2C");
  const r = createReport();
  for (const party of [
    { gstNumber: "" },
    undefined,
    { gstNumber: "bad" },
    { gstNumber },
  ])
    r.consume({ ...sale, party });
  assert.deepEqual(
    r.finish().buyers.map((x) => [x.label, x.count]),
    [
      ["B2B", 1],
      ["B2C", 1],
      ["Review", 2],
    ],
  );
});
test("mixed-rate HSN and IGST return follow original amounts even if note includes duplicate GST", () => {
  const r = createReport();
  r.consume(sale);
  r.consume(sale, false, [{ ...credit, totalAmount: 139.24 }], start);
  const result = r.finish();
  assert.equal(result.salesReturns.igst, -18);
  assert.equal(result.salesReturns.cgst, 0);
  assert.equal(result.outward.taxable, 200);
  assert.equal(result.outward.total, 23);
  assert.equal(result.locations[0].label, "Interstate");
  assert.equal(result.issueCount, 1);
  assert.deepEqual(
    result.hsn.map((h) => [h.label, h.taxable, h.total]),
    [
      ["123456", 100, 5],
      ["9405", 100, 18],
    ],
  );
});
test("edited exclusive lines, local split and aggregated HSN", () => {
  const r = createReport();
  const local = {
    ...sale,
    cgst: 20.5,
    sgst: 20.5,
    igst: 0,
    items: sale.items.map((l, i) => ({
      ...l,
      amount: i ? 100 : 200,
      hsnCode: "9405",
    })),
  };
  r.consume(local);
  r.consume(local, false, [credit], start);
  const result = r.finish();
  assert.equal(result.hsn.length, 1);
  assert.equal(result.hsn[0].taxable, 200);
  assert.equal(result.hsn[0].cgst, 11.5);
  assert.equal(result.hsn[0].sgst, 11.5);
  assert.equal(result.locations[0].label, "Intrastate");
  assert.equal(result.issueCount, 0);
});
test("purchase note reverses only the selected discounted item, retaining taxable freight", () => {
  const r = createReport();
  r.consume(sale);
  const freight = {
    ...bill,
    additionalCharges: [{ amount: 100, taxTreatment: "taxable", gstRate: 5 }],
    taxableAmount: 300,
    cgst: 20.5,
    sgst: 20.5,
    totalTax: 41,
  };
  r.consume(freight, true);
  r.consume(
    freight,
    true,
    [{ ...credit, items: [{ purchaseItemId: "l1", quantity: 1 }] }],
    start,
  );
  const result = r.finish();
  assert.equal(result.purchaseReturns.cgst, -9);
  assert.equal(result.purchaseReturns.sgst, -9);
  assert.equal(result.inward.taxable, 200);
  assert.equal(result.provisional.total, 23);
  assert.equal(result.payable, 18);
});
test("excess provisional credit never creates negative payable and unverified suppliers excluded", () => {
  const r = createReport();
  r.consume(bill, true);
  r.consume({ ...bill, party: null }, true);
  const x = r.finish();
  assert.equal(x.inward.total, 72);
  assert.equal(x.provisional.total, 36);
  assert.equal(x.balance, -36);
  assert.equal(x.payable, 0);
  assert.ok(x.issueCount);
});
test("cancelled documents, missing fields and suspect splits are isolated", () => {
  const r = createReport();
  r.consume({ ...sale, status: "CANCELLED" });
  r.consume({ ...sale, cgst: undefined });
  r.consume({ ...bill, igst: 1 }, true);
  r.consume({ ...sale, items: [] });
  r.consume({
    ...sale,
    items: sale.items.map((i) => ({ ...i, hsnCode: "12x" })),
  });
  const result = r.finish();
  assert.equal(result.counts.invoices, 2);
  assert.equal(result.provisional.total, 0);
  assert.equal(result.hsn[0].label, "Unverified");
  assert.equal(result.hsn[0].total, 82);
  assert.ok(result.issueCount >= 4);
});
test("prior partial notes consume rounding residue and prevent excess credits", () => {
  const r = createReport();
  const doc = {
    ...sale,
    items: [{ ...sale.items[0], quantity: 3, amount: 1.18 }],
    taxableAmount: 1,
    igst: 0.18,
    totalTax: 0.18,
  };
  const prior = {
    ...credit,
    createdAt: new Date("2025-02-10"),
    totalAmount: 0.39,
  };
  r.consume(
    doc,
    false,
    [
      prior,
      { ...credit, totalAmount: 0.73, items: [{ product: "a", quantity: 2 }] },
      credit,
    ],
    start,
  );
  const result = r.finish();
  assert.equal(result.salesReturns.taxable, -0.67);
  assert.equal(result.salesReturns.igst, -0.12);
  assert.equal(result.counts.salesReturns, 1);
  assert.ok(result.issueCount);
});
test("strict period validation and inclusive IST end date", () => {
  for (const query of [
    {},
    { from: "2025-02-29", to: "2025-03-01" },
    { from: "2025-01-02", to: "2025-01-01" },
    { from: "2023-01-01", to: "2025-01-01" },
    { from: ["2025-01-01"], to: "2025-01-02" },
  ])
    assert.equal(period(query), null);
  const range = period({ from: "2024-02-29", to: "2024-02-29" });
  assert.equal(range.start.toISOString(), "2024-02-28T18:30:00.000Z");
  assert.equal(range.end.toISOString(), "2024-02-29T18:30:00.000Z");
});
test("incomplete or mismatched purchase lines never increase provisional credit", () => {
  const r = createReport();
  for (const change of [
    { items: [] },
    { additionalCharges: "invalid" },
    { items: [{ ...bill.items[0], amount: 500 }] },
  ])
    r.consume({ ...bill, ...change }, true);
  const result = r.finish();
  assert.equal(result.inward.total, 108);
  assert.equal(result.provisional.total, 0);
  assert.ok(result.issueCount >= 3);
});
