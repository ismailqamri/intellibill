import { test } from "node:test";
import assert from "node:assert/strict";
import { purchaseSettlementPreview } from "./purchaseSettlementPreview.ts";
test("full-and-final preview keeps actual payment and non-cash discount separate", () => {
  assert.deepEqual(purchaseSettlementPreview(4741.83, "4700"), { payment: 4700, adjustment: 41.83, balance: 0 });
  assert.deepEqual(purchaseSettlementPreview(3741.83, "3700"), { payment: 3700, adjustment: 41.83, balance: 0 });
  assert.deepEqual(purchaseSettlementPreview(4741.83, "4741.83"), { payment: 4741.83, adjustment: 0, balance: 0 });
});
test("invalid, zero, negative, excessive and sub-paise settlements have no confirmable preview", () => {
  for (const amount of ["", " ", "0", "-1", "4741.84", "Infinity", "NaN", "4700.001"]) assert.equal(purchaseSettlementPreview(4741.83, amount), null);
  assert.equal(purchaseSettlementPreview(0, "1"), null);
});
