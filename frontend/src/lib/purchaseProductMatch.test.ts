import assert from "node:assert/strict";
import { test } from "node:test";
import { matchPurchaseProducts, productNameKey } from "./purchaseProductMatch.ts";

const plain = { name: "Steel Washer", hsnCode: "7318" };
const large = { name: "Steel Washer 10 mm", hsnCode: "7318" };
const duplicate = { name: "steel washer", hsnCode: "9999" };

test("exact normalized names precede related suggestions", () => {
  for (const spelling of ["Steel Washer", " STEEL   WASHER ", "Steel, Washer."]) {
    const match = matchPurchaseProducts([large, plain], spelling);
    assert.deepEqual(match.exact, [plain]);
    assert.equal(match.automatic, plain);
    assert.deepEqual(match.suggestions, [plain, large]);
  }
});
test("variants retain meaningful punctuation, sizes and identifiers", () => {
  assert.notEqual(productNameKey("Bolt 1.5"), productNameKey("Bolt 15"));
  assert.notEqual(productNameKey("Part A/B"), productNameKey("Part AB"));
  assert.equal(matchPurchaseProducts([large], "Steel Washer").exact.length, 0);
  const byHsn = matchPurchaseProducts([plain, large], "7318");
  assert.deepEqual(byHsn.suggestions, [plain, large]);
  assert.equal(byHsn.exact.length, 0);
  assert.equal(matchPurchaseProducts([plain, { name: "7318" }], "7318").automatic, undefined);
});
test("all exact matches remain available for manual selection", () => {
  const ambiguous = matchPurchaseProducts([plain, large, duplicate], "Steel Washer");
  assert.deepEqual(ambiguous.exact, [plain, duplicate]);
  assert.equal(ambiguous.automatic, undefined);
  assert.deepEqual(matchPurchaseProducts([plain, large], "New fixture").suggestions, []);
});
