const { test } = require('node:test');
const assert = require('node:assert/strict');
const { settlement } = require('../services/purchaseSettlement');
const { legacyPurchaseScope } = require('../services/legacyPurchaseScope');
test('pre-ownership purchase paid totals are preserved without inventing or overwriting historical payments', () => {
  const bill = { grandTotal: 1575, paidAmount: 500, balanceAmount: 1075, payments: [] };
  assert.equal(settlement(bill).paidAmount, 500); assert.equal(settlement(bill).balanceAmount, 1075);
  assert.deepEqual(bill.payments, []);
  const withNewPayment = { ...bill, paidAmount: 520, payments: [{ amount: 20 }] };
  assert.equal(settlement(withNewPayment).balanceAmount, 1055);
  assert.equal(settlement(withNewPayment).paidAmount, 520);
  const oldCredit = { grandTotal: 315, paidAmount: 31.5, payments: [] };
  assert.equal(settlement(oldCredit).balanceAmount, 283.5);
});
test('legacy access requires authentication and checks all known ownership fields', () => {
  assert.throws(() => legacyPurchaseScope(undefined), { status: 401 });
  const filter = legacyPurchaseScope('6aab6c184c75b333f01bda2b');
  assert.equal(filter.$and.length, 3);
  for (const field of ['user', 'userId', 'ownerId']) assert.ok(filter.$and.some(clause => clause.$or.some(option => option[field]?.$in)));
});
