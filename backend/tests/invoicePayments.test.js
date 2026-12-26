const { test } = require('node:test');
const assert = require('node:assert/strict');
const { invoiceSettlement } = require('../services/invoiceSettlement');
const { validatePaymentInput, validateSettlementInput } = require('../services/invoicePaymentService');
test('customer pending, partial and paid statuses derive from actual receipts', () => {
  assert.equal(invoiceSettlement({ grandTotal: 3487, payments: [] }).paymentStatus, 'PENDING');
  assert.equal(invoiceSettlement({ grandTotal: 3487, payments: [{ amount: 1000 }, { amount: 1000 }] }).balanceAmount, 1487);
  assert.equal(invoiceSettlement({ grandTotal: 3487, payments: [{ amount: 3487 }] }).paymentStatus, 'PAID');
});
test('3487 invoice settled for 3400 retains an 87 non-cash adjustment separately', () => {
  const result = invoiceSettlement({ grandTotal: 3487, payments: [{ amount: 3400 }], settlementAdjustments: [{ adjustmentAmount: 87 }] });
  assert.equal(result.totalPaymentsReceived, 3400); assert.equal(result.paidAmount, 3400); assert.equal(result.settlementAdjustment, 87); assert.equal(result.balanceAmount, 0); assert.equal(result.paymentStatus, 'SETTLED');
});
test('advances and returns reduce receivables once without manufacturing receipt records', () => {
  const result = invoiceSettlement({ grandTotal: 3487, advanceUsed: 500, payments: [{ amount: 2800 }], settlementAdjustments: [{ adjustmentAmount: 87 }] }, 100);
  assert.equal(result.totalPaymentsReceived, 2800); assert.equal(result.paidAmount, 3300); assert.equal(result.balanceAmount, 0);
});
test('customer validation requires actual money, date, retry key, reason and explicit approval', () => {
  const receipt = { amount: 3400, method: 'bank', paidAt: '2026-12-23', requestId: 'customer-payment-test-0001' };
  assert.equal(validatePaymentInput(receipt).amount, 3400);
  for (const patch of [{ amount: 0 }, { amount: -1 }, { amount: true }, { amount: Infinity }, { amount: 1.001 }, { paidAt: '2026-02-30' }, { paidAt: undefined }, { requestId: undefined }, { method: 'credit' }]) assert.throws(() => validatePaymentInput({ ...receipt, ...patch }), { status: 400 });
  const proposal = { confirmed: true, expectedBalance: 3487, reasonCategory: 'Customer settlement discount' };
  assert.equal(validateSettlementInput(proposal).expectedBalance, 3487);
  for (const patch of [{ confirmed: false }, { reasonCategory: 'Supplier settlement discount' }, { expectedBalance: -1 }, { reasonCategory: 'Other approved adjustment', reason: '' }]) assert.throws(() => validateSettlementInput({ ...proposal, ...patch }), { status: 400 });
});
