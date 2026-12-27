const PurchaseReturn = require('../models/PurchaseReturn');
const SupplierCredit = require('../models/SupplierCredit');
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

// Cash payments and consumed supplier credit settle a bill exactly once.
// Return adjustments come from source records, never from editable cached totals.
function settlement(purchase, returnAdjustment = 0) {
  const totalPayments = money((purchase.payments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0));
  const creditUsed = money(Number(purchase.creditUsed || 0));
  const ownerlessLegacy = !purchase.user && !purchase.userId && !purchase.ownerId;
  // Pre-ownership purchases can have historical paid totals without payment rows.
  // Preserve those existing settlements; never synthesize or rewrite payment history.
  const historicalPaid = ownerlessLegacy ? Math.max(0, Number(purchase.paidAmount || 0) - totalPayments - creditUsed) : 0;
  const paidAmount = money(totalPayments + creditUsed + historicalPaid);
  const settlementAdjustment = money((purchase.settlementAdjustments || []).reduce((sum, adjustment) => sum + Number(adjustment.adjustmentAmount || 0), 0));
  const balanceAmount = money(Math.max(0, Number(purchase.grandTotal || 0) - paidAmount - returnAdjustment - settlementAdjustment));
  const paymentStatus = balanceAmount === 0
    ? (purchase.settlementAdjustments?.length ? 'SETTLED' : 'PAID')
    : paidAmount > 0 ? 'PARTIAL' : 'PENDING';
  return { totalPayments, paidAmount, balanceAmount, paymentStatus, returnAdjustment: money(returnAdjustment), settlementAdjustment };
}
async function returnAdjustments(purchases, session = null) {
  if (!purchases.length) return new Map();
  const returns = await PurchaseReturn.find({ purchase: { $in: purchases.map(p => p._id) } }).session(session).lean();
  // A return issued as a credit note is accounted for through creditUsed/remainingAmount.
  // Do not also deduct it from its original bill.
  const credits = returns.length ? await SupplierCredit.find({ reference: { $in: returns.map(r => String(r._id)) } }).session(session).lean() : [];
  const issued = new Map();
  for (const credit of credits) issued.set(credit.reference, money((issued.get(credit.reference) || 0) + Number(credit.amount || 0)));
  const adjustments = new Map();
  for (const record of returns) {
    const key = String(record.purchase);
    adjustments.set(key, money((adjustments.get(key) || 0) + Math.max(0, Number(record.totalAmount || 0) - (issued.get(String(record._id)) || 0))));
  }
  return adjustments;
}
async function settledPurchases(purchases, session = null) {
  const adjustments = await returnAdjustments(purchases, session);
  return purchases.map(purchase => ({ ...purchase, ...settlement(purchase, adjustments.get(String(purchase._id)) || 0) }));
}
module.exports = { money, settlement, returnAdjustments, settledPurchases };
