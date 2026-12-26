const { legacyPurchaseScope: customerRecordScope } = require('./legacyPurchaseScope');
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Customer = require('../models/Customer');
const Ledger = require('../models/Ledger');
const { legacyPaidAmount, invoiceSettlement: settlement, invoiceReturnAdjustments: returnAdjustments } = require('./invoiceSettlement');
const { money } = require('./paymentValidation');
const { customerReceivables } = require('./customerReceivables');
const { fail, validatePaymentInput, validateSettlementInput: validateProposal } = require('./paymentValidation');
const settlementReasons = ['Customer settlement discount', 'Sales rate difference', 'Other approved adjustment'];
const validateSettlementInput = input => validateProposal(input, settlementReasons);
async function recordInvoicePayment(owner, invoiceId, input) {
  if (!mongoose.isValidObjectId(owner)) fail(401, 'Not authorized');
  if (!mongoose.isValidObjectId(invoiceId)) fail(404, 'Invoice not found');
  const payment = validatePaymentInput(input);
  const proposal = validateSettlementInput(input.settlement);
  // Adjustment values are calculated by the server; callers cannot override them.
  if (input.adjustmentAmount !== undefined || input.settlement?.adjustmentAmount !== undefined) fail(400, 'Settlement adjustments are calculated from the verified outstanding balance');
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const invoice = await Invoice.findOne({ _id: invoiceId, user: owner }).session(session);
      if (!invoice) fail(404, 'Invoice not found');
      if (invoice.customer && !await Customer.exists({ _id: invoice.customer, ...customerRecordScope(owner) }).session(session)) fail(404, 'Customer not found');
      if (invoice.status === 'CANCELLED' || invoice.cancelledAt) fail(400, 'Payments cannot be recorded on a cancelled invoice');
      const existing = invoice.payments.find(p => p.requestId === payment.requestId);
      const priorSettlement = invoice.settlementAdjustments.find(a => a.requestId === payment.requestId);
      const adjustments = await returnAdjustments([invoice], session);
      const returnAdjustment = adjustments.get(String(invoice._id)) || 0;
      if (existing) {
        const paymentMatches = existing.amount === payment.amount && existing.method === payment.method && existing.reference === payment.reference && existing.paidAt.getTime() === payment.paidAt.getTime();
        const settlementMatches = proposal
          ? priorSettlement && priorSettlement.originalBalance === proposal.expectedBalance && priorSettlement.reasonCategory === proposal.reasonCategory && priorSettlement.reason === proposal.reason
          : !priorSettlement;
        if (!paymentMatches || !settlementMatches) fail(409, 'This request ID was already used for a different payment or settlement');
      } else {
        if (priorSettlement) fail(409, 'This settlement request has already been recorded');
        const before = settlement(invoice, returnAdjustment);
        if (payment.amount > before.balanceAmount) fail(400, `Only ₹${before.balanceAmount.toFixed(2)} is outstanding`);
        if (proposal && proposal.expectedBalance !== before.balanceAmount) fail(409, 'The outstanding balance changed. Reload the bill and confirm the updated settlement.');
        const openingPaid = legacyPaidAmount(invoice);
        if (openingPaid > 0) invoice.legacyPaidAmount = openingPaid;
        let audit;
        if (proposal) {
          const adjustmentAmount = money(before.balanceAmount - payment.amount);
          // Never count a negotiated reduction as a payment or alter the original invoice total.
          if (adjustmentAmount < 0 || adjustmentAmount > before.balanceAmount) fail(400, 'Invalid settlement adjustment');
          invoice.settlementAdjustments.push({
            requestId: payment.requestId, originalBalance: before.balanceAmount,
            actualPayment: payment.amount, adjustmentAmount,
            reasonCategory: proposal.reasonCategory, reason: proposal.reason,
            date: payment.paidAt, user: owner, confirmedAt: new Date(),
          });
          audit = invoice.settlementAdjustments[invoice.settlementAdjustments.length - 1];
        }
        invoice.payments.push({ ...payment, user: owner });
        const after = settlement(invoice, returnAdjustment);
        invoice.paidAmount = after.paidAmount;
        invoice.balanceAmount = after.balanceAmount;
        invoice.paymentStatus = after.paymentStatus;
        await invoice.save({ session });
        const entries = [{
          user: owner, type: 'CREDIT', amount: payment.amount, paymentMethod: payment.method,
          source: 'Invoice Payment', sourceId: invoice._id,
          description: `Payment received for Invoice ${invoice.invoiceNumber}`,
          paymentDate: payment.paidAt, reference: payment.reference, settlementId: audit?._id,
        }];
        if (audit?.adjustmentAmount > 0) entries.push({
          user: owner, type: 'ADJUSTMENT', amount: audit.adjustmentAmount, paymentMethod: 'non_cash',
          source: 'Customer Settlement Adjustment', sourceId: invoice._id, settlementId: audit._id,
          description: `${proposal.reasonCategory}: ${proposal.reason} — Invoice ${invoice.invoiceNumber}`,
          paymentDate: payment.paidAt, reference: payment.reference,
        });
        // Both ledger rows and the invoice audit commit or roll back together.
        await Ledger.create(entries, { session, ordered: true });
      }
      result = {
        invoice: { ...invoice.toObject(), ...settlement(invoice, returnAdjustment) },
        duplicate: !!existing,
        customerSummary: invoice.customer ? await customerReceivables(owner, invoice.customer, session) : null,
      };
    });
    return result;
  } catch (error) {
    if (error.code === 20 || /Transaction numbers are only allowed|replica set/i.test(error.message)) fail(503, 'Payment recording requires MongoDB configured as a replica set. No payment was recorded.');
    throw error;
  } finally { await session.endSession(); }
}
module.exports = { recordInvoicePayment, validatePaymentInput, validateSettlementInput };
