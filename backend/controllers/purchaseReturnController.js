const mongoose = require("mongoose");
const PurchaseReturn = require("../models/PurchaseReturn");
const Purchase = require("../models/Purchase");
const Product = require("../models/Product");
const Ledger = require("../models/Ledger");
const SupplierCredit = require("../models/SupplierCredit");
const { legacyPurchaseScope } = require("../services/legacyPurchaseScope");
const { catalogScope } = require("../services/purchaseProductCreation");
const { fail, money } = require("../services/paymentValidation");

exports.createPurchaseReturn = async (req, res) => {
  try {
    const user = req.user?.id;
    if (!mongoose.isObjectIdOrHexString(user)) fail(401, "Not authorized.");
    const { purchaseId, items, reason } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(purchaseId) || !Array.isArray(items) || !items.length) {
      fail(400, "A purchase and return lines are required.");
    }

    const session = await mongoose.startSession();
    try {
      const purchaseReturn = await session.withTransaction(async () => {
        const purchase = await Purchase.findOne({ _id: purchaseId, ...legacyPurchaseScope(user) }).session(session);
        if (!purchase) fail(404, "Purchase not found.");
        const previous = await PurchaseReturn.find({ purchase: purchaseId }).session(session).lean();
        const returned = previous.flatMap(record => record.items);
        const returnItems = [];
        let totalReturnAmount = 0;

        for (const line of items) {
          const original = purchase.items.filter(item => item.product && String(item.product) === line?.productId);
          const purchaseItem = line?.purchaseItemId
            ? original.find(item => String(item._id) === line.purchaseItemId)
            : original.length === 1 ? original[0] : null;
          if (!purchaseItem) fail(400, "Select the original purchase line for this return.");
          const quantity = Number(line.quantity);
          if (!Number.isFinite(quantity) || quantity <= 0) fail(400, "Return quantity must be positive.");
          const related = [...returned, ...returnItems].filter(item => String(item.product) === line.productId);
          if (original.length > 1 && related.some(item => !item.purchaseItemId)) {
            fail(409, "A historical return cannot be linked to a specific purchase line. Review it before recording another return.");
          }
          const alreadyReturned = related.filter(item => !item.purchaseItemId || String(item.purchaseItemId) === String(purchaseItem._id))
            .reduce((sum, item) => sum + Number(item.quantity), 0);
          if (quantity > purchaseItem.quantity - alreadyReturned) {
            fail(400, `Return quantity exceeds the remaining purchase units for ${purchaseItem.productName}.`);
          }

          // Use the original snapshot even if the product's default conversion has changed.
          const conversionFactor = purchaseItem.conversionFactor ?? 1;
          const inventoryQuantity = Number((quantity * conversionFactor).toPrecision(15));
          if (!Number.isFinite(inventoryQuantity) || inventoryQuantity <= 0) fail(400, "Invalid return conversion.");
          const net = purchase.beforeRoundOff != null
            ? (purchaseItem.amount / purchaseItem.quantity) * quantity
            : purchaseItem.rate * quantity;
          const amount = money(net * (1 + purchaseItem.gstRate / 100));
          totalReturnAmount = money(totalReturnAmount + amount);
          returnItems.push({
            product: purchaseItem.product, purchaseItemId: purchaseItem._id, productName: purchaseItem.productName,
            quantity, conversionFactor, inventoryQuantity, rate: purchaseItem.rate, gstRate: purchaseItem.gstRate, amount,
          });
          const stock = await Product.updateOne({
            _id: purchaseItem.product, ...catalogScope(user), stock: { $gte: inventoryQuantity },
          }, { $inc: { stock: -inventoryQuantity } }, { session });
          if (!stock.matchedCount) fail(409, "There is insufficient inventory stock to record this return.");
        }

        const returnNumber = `PR-${new mongoose.Types.ObjectId()}`;
        const [record] = await PurchaseReturn.create([{
          returnNumber, purchase: purchase._id, supplier: purchase.supplier, items: returnItems, totalAmount: totalReturnAmount, reason,
        }], { session });
        if (purchase.balanceAmount > 0) {
          purchase.balanceAmount = Math.max(0, purchase.balanceAmount - totalReturnAmount);
          await purchase.save({ session });
        } else {
          await SupplierCredit.create([{
            supplier: purchase.supplier, amount: totalReturnAmount, remainingAmount: totalReturnAmount,
            reference: record._id, notes: `Purchase Return ${returnNumber}`,
          }], { session });
        }
        await Ledger.create([{
          user, type: "DEBIT", amount: totalReturnAmount, paymentMethod: "bank",
          source: "Purchase Return", sourceId: record._id, description: `Purchase Return ${returnNumber}`,
        }], { session });
        return record;
      });
      return res.status(201).json({ success: true, purchaseReturn });
    } finally {
      await session.endSession();
    }
  } catch (error) {
    if (error.code === 20 || /Transaction numbers are only allowed|replica set/i.test(error.message)) {
      return res.status(503).json({ success: false, message: "Saving purchase returns requires a MongoDB replica set." });
    }
    return res.status(error.status || 500).json({
      success: false, message: error.status ? error.message : "Could not save purchase return.",
    });
  }
};
