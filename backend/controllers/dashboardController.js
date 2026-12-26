const { legacyPurchaseScope } = require("../services/legacyPurchaseScope");
const Invoice = require("../models/Invoice");
const Purchase = require("../models/Purchase");
const Product = require("../models/Product");
const Ledger = require("../models/Ledger");
const Supplier = require("../models/Supplier");
const { ledgerScope } = require("../services/purchaseLedgerScope");
const { supplierPayables } = require("../services/supplierPayables");

exports.getDashboard = async (req, res) => {
  try {
    // Today's Date
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    // Today's Sales
    const todayInvoices = await Invoice.find({
      user: req.user.id,
      createdAt: { $gte: startOfDay },
    });

    const todaySales = todayInvoices.reduce(
      (sum, invoice) => sum + invoice.grandTotal,
      0
    );

    // Today's Purchases
    const todayPurchasesData = await Purchase.find({
      ...legacyPurchaseScope(req.user.id),
      createdAt: { $gte: startOfDay },
    });

    const todayPurchases = todayPurchasesData.reduce(
      (sum, purchase) => sum + purchase.grandTotal,
      0
    );

    // Ledger Balances
    const ledgerEntries = await Ledger.find(await ledgerScope(req.user.id));

    let cashBalance = 0;
    let upiBalance = 0;
    let bankBalance = 0;
    let cardBalance = 0;

    ledgerEntries.forEach((entry) => {
      if (entry.type === "ADJUSTMENT") return;
      const sign = entry.type === "CREDIT" ? 1 : -1;

      if (entry.paymentMethod === "cash") {
        cashBalance += sign * entry.amount;
      }

      if (entry.paymentMethod === "upi") {
        upiBalance += sign * entry.amount;
      }

      if (entry.paymentMethod === "bank" || entry.paymentMethod === "cheque") {
        bankBalance += sign * entry.amount;
      }

      if (entry.paymentMethod === "card") {
        cardBalance += sign * entry.amount;
      }
    });

    // Customer Outstanding
    const invoices = await Invoice.find({ user: req.user.id });

    const customerOutstanding = invoices.reduce(
      (sum, invoice) => sum + invoice.balanceAmount,
      0
    );

    // Supplier Outstanding
    const suppliers = await Supplier.find(legacyPurchaseScope(req.user.id)).select("_id").lean();
    const supplierSummaries = await Promise.all(suppliers.map(supplier => supplierPayables(req.user.id, supplier._id)));
    const supplierOutstanding = supplierSummaries.reduce((sum, summary) => sum + (summary?.totalOutstanding || 0), 0);

    // Low Stock Products
    const lowStockProducts = await Product.countDocuments({
      user: req.user.id,
      $expr: {
        $and: [
          { $gt: ["$stock", 0] },
          { $lte: ["$stock", "$reorderLevel"] },
        ],
      },
    });

    res.status(200).json({
      success: true,

      dashboard: {
        todaySales,
        todayPurchases,

        cashBalance,
        upiBalance,
        bankBalance,
        cardBalance,

        customerOutstanding,
        supplierOutstanding,

        lowStockProducts,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};