const { test } = require('node:test');
const assert = require('node:assert/strict');
const { settlement } = require('../services/purchaseSettlement');
const { validatePaymentInput } = require('../services/purchasePaymentService');
const base = { user: "current-owner", grandTotal: 118, payments: [] };
test('unpaid, partial, multiple partial and full payments derive status from records', () => {
  assert.deepEqual(settlement(base), { totalPayments: 0, paidAmount: 0, balanceAmount: 118, paymentStatus: 'PENDING', returnAdjustment: 0, settlementAdjustment: 0 });
  assert.equal(settlement({ ...base, payments: [{ amount: 18 }] }).paymentStatus, 'PARTIAL');
  assert.equal(settlement({ ...base, payments: [{ amount: 18 }, { amount: 50 }] }).balanceAmount, 50);
  assert.equal(settlement({ ...base, payments: [{ amount: 18 }, { amount: 50 }, { amount: 50 }] }).paymentStatus, 'PAID');
});
test('stale cached totals and status never override actual payment records', () => {
  const result = settlement({ ...base, paidAmount: 118, balanceAmount: 0, paymentStatus: 'PAID' });
  assert.equal(result.paidAmount, 0); assert.equal(result.balanceAmount, 118); assert.equal(result.paymentStatus, 'PENDING');
});
test('consumed credit and return adjustments are deducted once; currency rounds to paise', () => {
  const result = settlement({ grandTotal: 100, creditUsed: 20, payments: [{ amount: 10.1 }, { amount: 10.2 }] }, 30);
  assert.equal(result.paidAmount, 40.3); assert.equal(result.balanceAmount, 29.7);
});
const input = { amount: '10.50', method: 'cheque', reference: ' REF ', paidAt: '2026-12-23', requestId: 'test-request-00001' };
test('payment validation preserves date, reference and cheque method', () => {
  const result = validatePaymentInput(input);
  assert.equal(result.amount, 10.5); assert.equal(result.method, 'cheque'); assert.equal(result.reference, 'REF'); assert.equal(result.paidAt.toISOString(), '2026-12-23T00:00:00.000Z');
});
for (const amount of [0, -1, true, [], 'NaN', Infinity, 0.001, 12.345, Number.MAX_VALUE]) test(`rejects invalid payment amount ${amount}`, () => assert.throws(() => validatePaymentInput({ ...input, amount }), { status: 400 }));
for (const paidAt of ['', '2026-02-30', 'invalid', '2026-13-01', '2026-12-23T12:00:00Z']) test(`rejects invalid payment date ${paidAt}`, () => assert.throws(() => validatePaymentInput({ ...input, paidAt }), { status: 400 }));
test('rejects missing request IDs, invalid methods and malformed references', () => {
  for (const patch of [{ requestId: undefined }, { requestId: 'short' }, { method: 'other' }, { reference: {} }, { reference: 'x'.repeat(201) }]) assert.throws(() => validatePaymentInput({ ...input, ...patch }), { status: 400 });
});
