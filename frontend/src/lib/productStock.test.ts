import assert from "node:assert/strict";
import { test } from "node:test";
import { productStockLabel } from "./productStock.ts";

test("stock labels preserve the recorded quantity and unit, including zero and fractional stock", () => {
  assert.equal(productStockLabel({ stock: 155, unit: " PCS " }), "Available stock: 155 PCS");
  assert.equal(productStockLabel({ stock: 1.2345, unit: "KG" }), "Available stock: 1.2345 KG");
  assert.equal(productStockLabel({ stock: 0, unit: "Boxes" }), "Available stock: 0 Boxes");
});

test("missing legacy stock is different from recorded zero stock and a missing unit", () => {
  assert.equal(productStockLabel({ stock: 0, stockRecorded: false }), "Stock information unavailable");
  assert.equal(productStockLabel({ stock: null }), "Stock information unavailable");
  assert.equal(productStockLabel({ stock: 155 }), "Available stock: 155");
  assert.equal(productStockLabel({ stock: 155, unit: " " }), "Available stock: 155");
});
