import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSupplierList } from "./supplierResponses.ts";
test("preserves three distinct supplier IDs and case-distinct names", () => {
  const suppliers = [{ _id: "fixture-beta", name: "Synthetic Supplier Beta" }, { _id: "fixture-alpha-upper", name: "SYNTHETIC SUPPLIER ALPHA" }, { _id: "fixture-alpha-title", name: "Synthetic Supplier Alpha" }];
  assert.deepEqual(parseSupplierList({ success: true, suppliers }), suppliers);
});
test("API errors and malformed responses cannot silently become an empty supplier list", () => {
  for (const body of [null, {}, { success: false, suppliers: [] }, { success: true }, { success: true, suppliers: {} }, { success: true, count: 3, suppliers: [] }, { success: true, suppliers: [{ name: "Missing ID" }] }]) assert.throws(() => parseSupplierList(body), /Existing records are unchanged/);
  assert.deepEqual(parseSupplierList({ success: true, suppliers: [] }), []);
});
