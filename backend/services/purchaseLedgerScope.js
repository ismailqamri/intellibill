const { legacyPurchaseScope } = require("./legacyPurchaseScope");
const Purchase = require("../models/Purchase");
const Invoice = require("../models/Invoice");
async function ledgerScope(owner) {
  const purchases = await Purchase.find(legacyPurchaseScope(owner)).select("_id").lean();
  const invoices = await Invoice.find({ user: owner }).select("_id").lean();
  return { $or: [
    { user: owner },
    { user: { $exists: false }, source: { $nin: ["Purchase Payment", "Purchase Settlement Adjustment", "Invoice Payment", "Customer Settlement Adjustment"] } },
    { user: { $exists: false }, source: { $in: ["Purchase Payment", "Purchase Settlement Adjustment"] }, sourceId: { $in: purchases.map(p => p._id) } },
    { user: { $exists: false }, source: { $in: ["Invoice Payment", "Customer Settlement Adjustment"] }, sourceId: { $in: invoices.map(i => i._id) } },
  ] };
}

module.exports = { ledgerScope };
