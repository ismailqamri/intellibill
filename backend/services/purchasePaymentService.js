const { legacyPurchaseScope } = require('./legacyPurchaseScope');
const mongoose = require('mongoose');
const Purchase = require('../models/Purchase');
const Supplier = require('../models/Supplier');
const Ledger = require('../models/Ledger');
const { settlement, returnAdjustments, money } = require('./purchaseSettlement');
const { supplierPayables } = require('./supplierPayables');
const { fail, validatePaymentInput, validateSettlementInput: validateProposal } = require('./paymentValidation');
const settlementReasons = ['Supplier settlement discount', 'Purchase rate difference', 'Other approved adjustment'];
const validateSettlementInput = input => validateProposal(input, settlementReasons);
async function recordPayment(owner, purchaseId, input) {
  if (!mongoose.isValidObjectId(owner)) fail(401, 'Not authorized');
  if (!mongoose.isValidObjectId(purchaseId)) fail(404, 'Purchase not found');
  const payment = validatePaymentInput(input);
  const proposal = validateSettlementInput(input.settlement);
  // Adjustment values are calculated by the server; callers cannot override them.
  if (input.adjustmentAmount !== undefined || input.settlement?.adjustmentAmount !== undefined) fail(400, 'Settlement adjustments are calculated from the verified outstanding balance');
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const purchase = await Purchase.findOne({ _id: purchaseId, ...legacyPurchaseScope(owner) }).session(session);
      if (!purchase) fail(404, 'Purchase not found');
      if (!await Supplier.exists({ _id: purchase.supplier, ...legacyPurchaseScope(owner) }).session(session)) fail(404, 'Supplier not found');
      const existing = purchase.payments.find(p => p.requestId === payment.requestId);
      const priorSettlement = purchase.settlementAdjustments.find(a => a.requestId === payment.requestId);
      const adjustments = await returnAdjustments([purchase], session);
      const returnAdjustment = adjustments.get(String(purchase._id)) || 0;
      if (existing) {
        const paymentMatches = existing.amount === payment.amount && existing.method === payment.method && existing.reference === payment.reference && existing.paidAt.getTime() === payment.paidAt.getTime();
        const settlementMatches = proposal
          ? priorSettlement && priorSettlement.originalBalance === proposal.expectedBalance && priorSettlement.reasonCategory === proposal.reasonCategory && priorSettlement.reason === proposal.reason
          : !priorSettlement;
        if (!paymentMatches || !settlementMatches) fail(409, 'This request ID was already used for a different payment or settlement');
      } else {
        if (priorSettlement) fail(409, 'This settlement request has already been recorded');
        const before = settlement(purchase, returnAdjustment);
        if (payment.amount > before.balanceAmount) fail(400, `Only ₹${before.balanceAmount.toFixed(2)} is outstanding`);
        if (proposal && proposal.expectedBalance !== before.balanceAmount) fail(409, 'The outstanding balance changed. Reload the bill and confirm the updated settlement.');
        let audit;
        if (proposal) {
          const adjustmentAmount = money(before.balanceAmount - payment.amount);
          // Never count a negotiated reduction as a payment or alter the original bill total.
          if (adjustmentAmount < 0 || adjustmentAmount > before.balanceAmount) fail(400, 'Invalid settlement adjustment');
          purchase.settlementAdjustments.push({
            requestId: payment.requestId, originalBalance: before.balanceAmount,
            actualPayment: payment.amount, adjustmentAmount,
            reasonCategory: proposal.reasonCategory, reason: proposal.reason,
            date: payment.paidAt, user: owner, confirmedAt: new Date(),
          });
          audit = purchase.settlementAdjustments[purchase.settlementAdjustments.length - 1];
        }
        purchase.payments.push(payment);
        // Retain unitemized historical payments on pre-ownership bills.
        purchase.paidAmount = money(before.paidAmount + payment.amount);
        const after = settlement(purchase, returnAdjustment);
        purchase.paidAmount = after.paidAmount;
        purchase.balanceAmount = after.balanceAmount;
        purchase.paymentStatus = after.paymentStatus;
        await purchase.save({ session });
        const entries = [{
          user: owner, type: 'DEBIT', amount: payment.amount, paymentMethod: payment.method,
          source: 'Purchase Payment', sourceId: purchase._id,
          description: `Payment for Purchase ${purchase.billNumber}`,
          paymentDate: payment.paidAt, reference: payment.reference, settlementId: audit?._id,
        }];
        if (audit?.adjustmentAmount > 0) entries.push({
          user: owner, type: 'ADJUSTMENT', amount: audit.adjustmentAmount, paymentMethod: 'non_cash',
          source: 'Purchase Settlement Adjustment', sourceId: purchase._id, settlementId: audit._id,
          description: `${proposal.reasonCategory}: ${proposal.reason} — Purchase ${purchase.billNumber}`,
          paymentDate: payment.paidAt, reference: payment.reference,
        });
        // Both ledger rows and the purchase audit commit or roll back together.
        await Ledger.create(entries, { session, ordered: true });
      }
      result = {
        purchase: { ...purchase.toObject(), ...settlement(purchase, returnAdjustment) },
        duplicate: !!existing,
        supplierSummary: await supplierPayables(owner, purchase.supplier, session),
      };
    });
    return result;
  } catch (error) {
    if (error.code === 20 || /Transaction numbers are only allowed|replica set/i.test(error.message)) fail(503, 'Payment recording requires MongoDB configured as a replica set. No payment was recorded.');
    throw error;
  } finally { await session.endSession(); }
}
module.exports = { recordPayment, validatePaymentInput, validateSettlementInput };
