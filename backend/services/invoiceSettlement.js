const SalesReturn = require('../models/SalesReturn');
const CustomerAdvance = require('../models/CustomerAdvance');
const { money } = require('./paymentValidation');
function legacyPaidAmount(invoice) {
  if (invoice.legacyPaidAmount != null) return invoice.legacyPaidAmount;
  if (invoice.payments?.length || invoice.settlementAdjustments?.length) return 0;
  // Old paid totals already include any applied advance.
  return money(Math.max(0, Number(invoice.paidAmount || 0) - Number(invoice.advanceUsed || 0)));
}
function invoiceSettlement(invoice, returnAdjustment = 0) {
  const totalPaymentsReceived = money((invoice.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0));
  const advanceApplied = money(Number(invoice.advanceUsed || 0));
  const paidAmount = money(totalPaymentsReceived + advanceApplied + legacyPaidAmount(invoice));
  const settlementAdjustment = money((invoice.settlementAdjustments || []).reduce((sum, a) => sum + Number(a.adjustmentAmount || 0), 0));
  const balanceAmount = money(Math.max(0, Number(invoice.grandTotal || 0) - paidAmount - settlementAdjustment - returnAdjustment));
  const paymentStatus = balanceAmount === 0 ? (invoice.settlementAdjustments?.length ? 'SETTLED' : 'PAID') : paidAmount > 0 ? 'PARTIAL' : 'PENDING';
  return { totalPaymentsReceived, advanceApplied, paidAmount, settlementAdjustment, returnAdjustment: money(returnAdjustment), balanceAmount, paymentStatus };
}
async function invoiceReturnAdjustments(invoices, session = null) {
  if (!invoices.length) return new Map();
  const returns = await SalesReturn.find({ invoice: { $in: invoices.map(i => i._id) } }).session(session).lean();
  const advances = returns.length ? await CustomerAdvance.find({ reference: { $in: returns.map(r => String(r._id)) } }).session(session).lean() : [];
  const credited = new Map();
  for (const a of advances) credited.set(a.reference, money((credited.get(a.reference) || 0) + Number(a.amount || 0)));
  const adjustments = new Map();
  for (const r of returns) {
    const key = String(r.invoice);
    adjustments.set(key, money((adjustments.get(key) || 0) + Math.max(0, Number(r.totalAmount || 0) - (credited.get(String(r._id)) || 0))));
  }
  return adjustments;
}
async function settledInvoices(invoices, session = null) {
  const adjustments = await invoiceReturnAdjustments(invoices, session);
  return invoices.map(invoice => ({ ...invoice, ...invoiceSettlement(invoice, adjustments.get(String(invoice._id)) || 0) }));
}
module.exports = { legacyPaidAmount, invoiceSettlement, invoiceReturnAdjustments, settledInvoices };
