const { legacyPurchaseScope } = require("./legacyPurchaseScope");
const Supplier = require('../models/Supplier');
const Purchase = require('../models/Purchase');
const SupplierCredit = require('../models/SupplierCredit');
const { money, settledPurchases } = require('./purchaseSettlement');
async function supplierPayables(owner, supplierId, session = null) {
  const supplier = await Supplier.findOne({ _id: supplierId, ...legacyPurchaseScope(owner) }).session(session).lean();
  if (!supplier) return null;
  const purchases = await settledPurchases(await Purchase.find({ supplier: supplierId, ...legacyPurchaseScope(owner) }).session(session).lean(), session);
  // Credits have no owner field in the existing schema; resolve via the verified supplier.
  const credits = await SupplierCredit.find({ supplier: supplierId }).session(session).lean();
  const remainingCredit = money(credits.reduce((sum, credit) => sum + Number(credit.remainingAmount || 0), 0));
  const billOutstanding = money(purchases.reduce((sum, purchase) => sum + purchase.balanceAmount, 0));
  return {
    supplierId, totalBills: purchases.length,
    totalPurchases: money(purchases.reduce((sum, p) => sum + Number(p.grandTotal || 0), 0)),
    totalPaid: money(purchases.reduce((sum, p) => sum + p.paidAmount, 0)),
    totalPayments: money(purchases.reduce((sum, p) => sum + p.totalPayments, 0)),
    totalSettlementAdjustments: money(purchases.reduce((sum, p) => sum + p.settlementAdjustment, 0)),
    billOutstanding, remainingCredit,
    totalOutstanding: money(Math.max(0, billOutstanding - remainingCredit)),
  };
}
module.exports = { supplierPayables };
