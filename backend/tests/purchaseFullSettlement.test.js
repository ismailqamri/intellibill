const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { settlement } = require('../services/purchaseSettlement');
const { validateSettlementInput } = require('../services/purchasePaymentService');
const Ledger = require('../models/Ledger');
const proposal = { confirmed: true, expectedBalance: 4741.83, reasonCategory: 'Supplier settlement discount' };
test('settlement totals keep the actual payment separate from the discount and preserve the bill amount', () => {
  const bill = { user: 'owner', grandTotal: 4741.83, paidAmount: 4700, payments: [{ amount: 4700 }], settlementAdjustments: [{ adjustmentAmount: 41.83 }] };
  const result = settlement(bill);
  assert.equal(result.paidAmount, 4700); assert.equal(result.settlementAdjustment, 41.83); assert.equal(result.balanceAmount, 0); assert.equal(result.paymentStatus, 'SETTLED'); assert.equal(bill.grandTotal, 4741.83);
});
test('ordinary partial payment leaves a balance until explicitly settled', () => {
  const result = settlement({ user: 'owner', grandTotal: 4741.83, payments: [{ amount: 4700 }] });
  assert.equal(result.balanceAmount, 41.83); assert.equal(result.paymentStatus, 'PARTIAL'); assert.equal(result.settlementAdjustment, 0);
});
test('settlement validates explicit approval, a current balance and a reason', () => {
  assert.equal(validateSettlementInput(undefined), null);
  assert.deepEqual(validateSettlementInput(proposal), { expectedBalance: 4741.83, reasonCategory: 'Supplier settlement discount', reason: 'Supplier settlement discount' });
  for (const bad of [null, {}, { ...proposal, confirmed: false }, { ...proposal, confirmed: 'true' }, { ...proposal, reasonCategory: 'Anything' }, { ...proposal, reason: 123 }, { ...proposal, reason: 'x'.repeat(501) }, { ...proposal, reasonCategory: 'Other approved adjustment' }, { ...proposal, expectedBalance: -1 }, { ...proposal, expectedBalance: 0 }, { ...proposal, expectedBalance: 1.001 }]) assert.throws(() => validateSettlementInput(bad), { status: 400 });
});
test('the ledger schema prevents adjustments being disguised as cash or money movements', () => {
  const common = { amount: 41.83, source: 'Purchase Settlement Adjustment', user: new mongoose.Types.ObjectId() };
  assert.equal(new Ledger({ ...common, type: 'ADJUSTMENT', paymentMethod: 'non_cash' }).validateSync(), undefined);
  assert.ok(new Ledger({ ...common, type: 'ADJUSTMENT', paymentMethod: 'cash' }).validateSync());
  assert.ok(new Ledger({ ...common, type: 'CREDIT', paymentMethod: 'non_cash' }).validateSync());
  assert.ok(new Ledger({ ...common, type: 'DEBIT', paymentMethod: 'non_cash' }).validateSync());
});
