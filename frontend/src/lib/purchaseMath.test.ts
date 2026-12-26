import assert from "node:assert/strict";
import { test } from "node:test";
import { purchaseMoneyInput, purchaseLineAmounts, purchaseTotals, purchaseUnits, reconcileSupplierPayable } from "./purchaseMath.mjs";

test("package quantity and per-package cost remain separate from stock", () => {
  const packet = { baseUnit: "PCS", purchaseUnit: "Packet", conversionFactor: 500 };
  assert.equal(purchaseUnits(2, packet)?.inventoryQuantity, 1000);
  assert.equal(purchaseUnits(1, packet)?.inventoryQuantity, 500);
  assert.equal(purchaseUnits(4, { baseUnit: "Nos" })?.inventoryQuantity, 4);
  assert.equal(purchaseUnits(3)?.inventoryQuantity, 3);
  assert.equal(purchaseUnits(2, { baseUnit: "PCS", purchaseUnit: "Packet" }), null);
  assert.equal(purchaseUnits(2, { baseUnit: "KG", purchaseUnit: "KG", conversionFactor: 500 }), null);
  assert.deepEqual(purchaseLineAmounts(2, 276), { discountAmount: 0, amount: 552 });
  assert.deepEqual(purchaseLineAmounts(4, 488, 49), { discountAmount: 956.48, amount: 995.52 });
});

test("reconciles the fictional bill using independent CGST and SGST rounding", () => {
  const items = [
    { quantity: 4, rate: 488, discountPercent: 49, gstRate: 18 },
    { quantity: 2, rate: 276, gstRate: 18 },
    { quantity: 1, rate: 62, gstRate: 18 },
  ];
  const charges = [{ name: "Freight fixture", amount: 60, taxTreatment: "taxable" as const, gstRate: 18 }];
  const result = purchaseTotals(items, charges, "intra", -0.04);
  assert.deepEqual(result, {
    itemSubtotal: 1609.52, taxableCharges: 60, nonTaxableCharges: 0, taxableAmount: 1669.52,
    cgst: 150.26, sgst: 150.26, igst: 0, totalTax: 300.52, beforeRoundOff: 1970.04, grandTotal: 1970,
  });
  assert.equal(purchaseTotals(items, charges, "intra", 0.12).grandTotal, 1970.16);
  assert.equal(purchaseTotals(items, charges, "intra", 0).grandTotal, 1970.04);
});

test("mixed charges keep non-taxable amounts outside the GST base", () => {
  const result = purchaseTotals([{ quantity: 1, rate: 100, gstRate: 18 }], [
    { name: "Transport fixture", amount: 25, taxTreatment: "non_taxable", gstRate: 0 },
    { name: "Freight fixture", amount: 10, taxTreatment: "taxable", gstRate: 5 },
    { name: "Handling fixture", amount: 5, taxTreatment: "taxable", gstRate: 18 },
  ], "inter", 0.11);
  assert.equal(result.taxableAmount, 115);
  assert.equal(result.nonTaxableCharges, 25);
  assert.equal(result.igst, 19.4);
  assert.equal(result.grandTotal, 159.51);
  assert.equal(purchaseMoneyInput(-0.42), -0.42);
  assert.equal(purchaseMoneyInput(0), 0);
  assert.equal(purchaseMoneyInput(0.005), null);
  assert.equal(purchaseTotals([{ quantity: 1, rate: 8577.42, gstRate: 0 }], [], "intra", -0.42).grandTotal, 8577);
});

test("the supplier payable sets a signed adjustment without changing the pre-round-off totals", () => {
  for (const [before, entered, payable, roundOff] of [
    [1970.04, "1970.00", 1970, -0.04],
    [8577.42, "8,577.00", 8577, -0.42],
    [1970.04, "1,971.00", 1971, 0.96],
    [10, "0.00", 0, -10],
    [1970.04, "1970.04", 1970.04, 0],
  ] as const) {
    assert.deepEqual(reconcileSupplierPayable(before, entered), { status: "ready", payable, roundOff });
  }
});

test("validates missing, negative, and over-precision supplier invoice amounts without rounding them", () => {
  for (const empty of [null, "", "  "]) assert.equal(reconcileSupplierPayable(1970.04, empty).status, "missing");
  for (const invalid of ["-1", "-0.01", "1970.001", "1,97", "1e3", "abc", true, Infinity]) {
    assert.equal(reconcileSupplierPayable(1970.04, invalid).status, "invalid");
  }
});
