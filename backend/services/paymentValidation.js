// Pure validation shared by customer receipts and supplier payments.
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function positiveMoney(value, label) {
  if (!['number', 'string'].includes(typeof value)) fail(400, `A valid ${label} is required`);
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || !Number.isSafeInteger(Math.round(number * 100)) || Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) fail(400, `${label} must be positive with at most two decimal places`);
  return money(number);
}
function validatePaymentInput(input) {
  if (!input || typeof input !== 'object') fail(400, 'Payment details are required');
  const amount = positiveMoney(input.amount, 'Payment amount');
  if (!['cash', 'upi', 'bank', 'cheque', 'card'].includes(input.method)) fail(400, 'Invalid payment method');
  if (input.reference != null && (typeof input.reference !== 'string' || input.reference.length > 200)) fail(400, 'Reference must be text of at most 200 characters');
  if (typeof input.paidAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.paidAt) || !Number.isFinite(Date.parse(input.paidAt)) || new Date(input.paidAt).toISOString().slice(0, 10) !== input.paidAt) fail(400, 'A valid payment date is required (YYYY-MM-DD)');
  if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestId)) fail(400, 'A unique payment request ID is required');
  return { amount, method: input.method, reference: (input.reference || '').trim(), paidAt: new Date(input.paidAt), requestId: input.requestId };
}
function validateSettlementInput(input, reasons) {
  if (input === undefined) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.confirmed !== true) fail(400, 'Explicit confirmation is required for a full-and-final settlement');
  const expectedBalance = positiveMoney(input.expectedBalance, 'Original outstanding balance');
  if (!reasons.includes(input.reasonCategory)) fail(400, 'Choose an approved adjustment reason');
  if (input.reason != null && (typeof input.reason !== 'string' || input.reason.length > 500)) fail(400, 'Adjustment reason must be text of at most 500 characters');
  const detail = (input.reason || '').trim();
  if (input.reasonCategory === 'Other approved adjustment' && detail.length < 3) fail(400, 'Describe the other approved adjustment');
  return { expectedBalance, reasonCategory: input.reasonCategory, reason: detail || input.reasonCategory };
}
module.exports = { money, fail, positiveMoney, validatePaymentInput, validateSettlementInput };
