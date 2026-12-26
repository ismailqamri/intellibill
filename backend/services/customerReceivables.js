const Invoice = require('../models/Invoice');
const Customer = require('../models/Customer');
const { legacyPurchaseScope: customerRecordScope } = require('./legacyPurchaseScope');
const { settledInvoices } = require('./invoiceSettlement');
const { money } = require('./paymentValidation');
async function customerReceivables(owner, customerId, session = null) {
  const customer = await Customer.findOne({ _id: customerId, ...customerRecordScope(owner) }).session(session).lean();
  if (!customer) return null;
  const invoices = await settledInvoices(await Invoice.find({ customer: customerId, user: owner, status: { $ne: 'CANCELLED' } }).session(session).lean(), session);
  return {
    customer, customerId, totalInvoices: invoices.length,
    totalSales: money(invoices.reduce((s, i) => s + Number(i.grandTotal || 0), 0)),
    totalPaid: money(invoices.reduce((s, i) => s + i.paidAmount, 0)),
    totalPaymentsReceived: money(invoices.reduce((s, i) => s + i.totalPaymentsReceived, 0)),
    advanceApplied: money(invoices.reduce((s, i) => s + i.advanceApplied, 0)),
    totalSettlementAdjustments: money(invoices.reduce((s, i) => s + i.settlementAdjustment, 0)),
    totalOutstanding: money(invoices.reduce((s, i) => s + i.balanceAmount, 0)),
  };
}
module.exports = { customerReceivables };
