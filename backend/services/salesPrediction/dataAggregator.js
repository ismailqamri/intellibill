const mongoose = require("mongoose");
const Invoice = require("../../models/Invoice");
const Product = require("../../models/Product");
const Purchase = require("../../models/Purchase");
const SalesReturn = require("../../models/SalesReturn");
const SupplierProductPolicy = require("../../models/SupplierProductPolicy");
const {
  WEEKDAY_NAMES,
  WEEKDAY_FULL_NAMES,
  toIstDateKey,
  istKeyToUtcStart,
  shiftDateKey,
  weekdayOfKey,
  diffDays,
  listDateKeys,
  round2,
} = require("./dateUtils");

const MAX_TIME_MS = 8000;

/**
 * Aggregate historical sales, returns, purchases, and product stock over [to - lookbackDays + 1, to].
 */
async function aggregateSalesAndInventory(
  ownerId,
  { lookbackDays = 90, includeReturns = true, now = new Date() } = {},
  models = {}
) {
  const InvoiceModel = models.InvoiceModel || Invoice;
  const ProductModel = models.ProductModel || Product;
  const PurchaseModel = models.PurchaseModel || Purchase;
  const SalesReturnModel = models.SalesReturnModel || SalesReturn;
  const PolicyModel = models.PolicyModel || SupplierProductPolicy;

  const toKey = toIstDateKey(now);
  const fromKey = shiftDateKey(toKey, -(lookbackDays - 1));
  const startUtc = istKeyToUtcStart(fromKey);
  const endExclusiveUtc = istKeyToUtcStart(shiftDateKey(toKey, 1));
  const dateKeys = listDateKeys(fromKey, toKey);

  const ownerQuery = mongoose.isValidObjectId(ownerId)
    ? {
        $or: [
          { user: new mongoose.Types.ObjectId(String(ownerId)) },
          { user: { $exists: false } },
          { user: null },
        ],
      }
    : {};

  const invoiceFilter = {
    status: { $ne: "CANCELLED" },
    $or: [{ cancelledAt: null }, { cancelledAt: { $exists: false } }],
    invoiceDate: { $gte: startUtc, $lt: endExclusiveUtc },
  };

  const [invoices, products, returns, recentPurchases, policies] = await Promise.all([
    InvoiceModel.find(invoiceFilter)
      .select("invoiceDate grandTotal taxableAmount totalTax items status cancelledAt")
      .maxTimeMS(MAX_TIME_MS)
      .lean(),
    ProductModel.find(ownerQuery)
      .select("_id name category price stock unit reorderLevel supplier")
      .maxTimeMS(MAX_TIME_MS)
      .lean(),
    includeReturns
      ? SalesReturnModel.find({
          createdAt: { $gte: startUtc, $lt: endExclusiveUtc },
        })
          .select("createdAt totalAmount items invoice")
          .maxTimeMS(MAX_TIME_MS)
          .lean()
      : Promise.resolve([]),
    PurchaseModel.find({})
      .sort({ purchaseDate: -1 })
      .limit(500)
      .select("purchaseDate items")
      .maxTimeMS(MAX_TIME_MS)
      .lean(),
    mongoose.isValidObjectId(ownerId)
      ? PolicyModel.find({
          user: new mongoose.Types.ObjectId(String(ownerId)),
          active: true,
        })
          .select("product leadTimeDays moq packSize safetyStock preferred")
          .maxTimeMS(MAX_TIME_MS)
          .lean()
      : Promise.resolve([]),
  ]);

  // Build latest purchase unit cost lookup per product
  const latestUnitCostByProduct = new Map();
  for (const purchase of recentPurchases || []) {
    for (const item of purchase.items || []) {
      const pid = item.product ? String(item.product) : null;
      if (!pid || latestUnitCostByProduct.has(pid)) continue;
      const rate = Number(item.rate);
      if (Number.isFinite(rate) && rate > 0) {
        const factor = Number(item.conversionFactor);
        const unitCost = Number.isFinite(factor) && factor > 0 ? rate / factor : rate;
        latestUnitCostByProduct.set(pid, round2(unitCost));
      }
    }
  }

  // Build active/preferred policy lookup per product
  const policyByProduct = new Map();
  for (const policy of policies || []) {
    const pid = String(policy.product);
    const existing = policyByProduct.get(pid);
    if (!existing || policy.preferred) {
      policyByProduct.set(pid, policy);
    }
  }

  // Daily business buckets
  const dailyMap = new Map(
    dateKeys.map((date) => [
      date,
      {
        date,
        dayOfWeek: weekdayOfKey(date),
        grossRevenue: 0,
        taxableRevenue: 0,
        returnsAmount: 0,
        netRevenue: 0,
        invoiceCount: 0,
        unitsSold: 0,
      },
    ])
  );

  // Per-product map initialized with catalog products
  const productMap = new Map();
  for (const product of products || []) {
    const pid = String(product._id);
    const policy = policyByProduct.get(pid) || null;
    productMap.set(pid, {
      productId: pid,
      name: product.name || "Unnamed Product",
      category: String(product.category || "Uncategorized").trim() || "Uncategorized",
      price: Number.isFinite(Number(product.price)) ? Number(product.price) : 0,
      unit: String(product.unit || "units").trim() || "units",
      currentStock: Number.isFinite(Number(product.stock)) ? Number(product.stock) : 0,
      reorderLevel: Number.isFinite(Number(product.reorderLevel)) ? Number(product.reorderLevel) : 10,
      estimatedUnitCost: latestUnitCostByProduct.get(pid) ?? null,
      policyLeadTimeDays: policy ? Number(policy.leadTimeDays) : null,
      policySafetyStock: policy ? Number(policy.safetyStock) : null,
      policyMoq: policy ? Number(policy.moq) : null,
      dailyUnitsMap: new Map(),
      dailyRevenueMap: new Map(),
      grossUnitsSold: 0,
      returnedUnits: 0,
      grossRevenue: 0,
      returnedRevenue: 0,
      hasDecimalQuantities: !Number.isInteger(
        Number.isFinite(Number(product.stock)) ? Number(product.stock) : 0
      ),
    });
  }

  let firstInvoiceKey = null;

  for (const inv of invoices || []) {
    if (inv.status === "CANCELLED" || (inv.cancelledAt !== null && inv.cancelledAt !== undefined)) continue;
    const invDate = inv.invoiceDate instanceof Date ? inv.invoiceDate : new Date(inv.invoiceDate);
    if (Number.isNaN(invDate.getTime())) continue;
    const key = toIstDateKey(invDate);
    const bucket = dailyMap.get(key);
    if (!bucket) continue;

    if (!firstInvoiceKey || key < firstInvoiceKey) {
      firstInvoiceKey = key;
    }

    const grandTotal = Number(inv.grandTotal || 0);
    const taxable = Number(inv.taxableAmount || 0);
    if (Number.isFinite(grandTotal) && grandTotal >= 0) {
      bucket.grossRevenue += grandTotal;
    }
    if (Number.isFinite(taxable) && taxable >= 0) {
      bucket.taxableRevenue += taxable;
    }
    bucket.invoiceCount += 1;

    for (const item of inv.items || []) {
      const qty = Number(item.quantity);
      const amt = Number(item.amount);
      const validQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
      const validAmt = Number.isFinite(amt) && amt >= 0 ? amt : 0;
      bucket.unitsSold += validQty;

      const pid = item.product ? String(item.product) : null;
      if (!pid) continue;
      if (!productMap.has(pid)) {
        productMap.set(pid, {
          productId: pid,
          name: item.productName || "Archived Product",
          category: "Uncategorized",
          price: Number.isFinite(Number(item.rate)) ? Number(item.rate) : 0,
          unit: "units",
          currentStock: 0,
          reorderLevel: 10,
          estimatedUnitCost: latestUnitCostByProduct.get(pid) ?? null,
          policyLeadTimeDays: null,
          policySafetyStock: null,
          policyMoq: null,
          dailyUnitsMap: new Map(),
          dailyRevenueMap: new Map(),
          grossUnitsSold: 0,
          returnedUnits: 0,
          grossRevenue: 0,
          returnedRevenue: 0,
          hasDecimalQuantities: false,
        });
      }
      const pEntry = productMap.get(pid);
      if (validQty > 0 && !Number.isInteger(validQty)) {
        pEntry.hasDecimalQuantities = true;
      }
      pEntry.grossUnitsSold += validQty;
      pEntry.grossRevenue += validAmt;
      pEntry.dailyUnitsMap.set(key, (pEntry.dailyUnitsMap.get(key) || 0) + validQty);
      pEntry.dailyRevenueMap.set(key, (pEntry.dailyRevenueMap.get(key) || 0) + validAmt);
    }
  }

  for (const ret of returns || []) {
    const retDate = ret.createdAt instanceof Date ? ret.createdAt : new Date(ret.createdAt);
    if (Number.isNaN(retDate.getTime())) continue;
    const key = toIstDateKey(retDate);
    const bucket = dailyMap.get(key);
    if (bucket) {
      const retAmt = Number(ret.totalAmount || 0);
      if (Number.isFinite(retAmt) && retAmt > 0) {
        bucket.returnsAmount += retAmt;
      }
    }
    for (const item of ret.items || []) {
      const pid = item.product ? String(item.product) : null;
      const pEntry = pid ? productMap.get(pid) : null;
      if (!pEntry) continue;
      const qty = Number(item.quantity);
      const amt = Number(item.amount);
      if (Number.isFinite(qty) && qty > 0) {
        pEntry.returnedUnits += qty;
        const prev = pEntry.dailyUnitsMap.get(key) || 0;
        pEntry.dailyUnitsMap.set(key, Math.max(0, prev - qty));
      }
      if (Number.isFinite(amt) && amt > 0) {
        pEntry.returnedRevenue += amt;
        const prevRev = pEntry.dailyRevenueMap.get(key) || 0;
        pEntry.dailyRevenueMap.set(key, Math.max(0, prevRev - amt));
      }
    }
  }

  // Finalize daily series
  const dailySeries = dateKeys.map((date) => {
    const row = dailyMap.get(date);
    const netRevenue = Math.max(0, round2(row.grossRevenue - row.returnsAmount));
    return {
      ...row,
      grossRevenue: round2(row.grossRevenue),
      taxableRevenue: round2(row.taxableRevenue),
      returnsAmount: round2(row.returnsAmount),
      netRevenue,
      unitsSold: round2(row.unitsSold),
    };
  });

  // Active series starts at first observed invoice date (or full window if none)
  const activeStartKey = firstInvoiceKey || fromKey;
  const activeDateKeys = listDateKeys(activeStartKey, toKey);
  const activeDailySeries = dailySeries.filter((d) => d.date >= activeStartKey);
  const activeSpanDays = Math.max(1, activeDateKeys.length);

  // Weekday seasonality summary across active days
  const weekdayBuckets = Array.from({ length: 7 }, (_, dow) => ({
    dayOfWeek: dow,
    label: WEEKDAY_NAMES[dow],
    fullLabel: WEEKDAY_FULL_NAMES[dow],
    daysCount: 0,
    totalRevenue: 0,
    totalInvoices: 0,
  }));

  for (const day of activeDailySeries) {
    const b = weekdayBuckets[day.dayOfWeek];
    b.daysCount += 1;
    b.totalRevenue += day.netRevenue;
    b.totalInvoices += day.invoiceCount;
  }

  const overallDailyMean =
    activeDailySeries.length > 0
      ? activeDailySeries.reduce((s, d) => s + d.netRevenue, 0) / activeDailySeries.length
      : 0;

  const weekdayStats = weekdayBuckets.map((b) => {
    const avgRevenue = b.daysCount > 0 ? round2(b.totalRevenue / b.daysCount) : 0;
    const avgInvoices = b.daysCount > 0 ? round2(b.totalInvoices / b.daysCount) : 0;
    const index = overallDailyMean > 0 ? round2(avgRevenue / overallDailyMean) : 1;
    return {
      dayOfWeek: b.dayOfWeek,
      label: b.label,
      fullLabel: b.fullLabel,
      avgRevenue,
      avgInvoices,
      index,
    };
  });

  // Finalize per-product records
  const halfSplitIndex = Math.floor(activeDateKeys.length / 2);
  const halfSplitKey = activeDateKeys[halfSplitIndex] || activeStartKey;
  const categoryMap = new Map();

  const productRecords = Array.from(productMap.values()).map((entry) => {
    const dailyUnits = activeDateKeys.map((date) => ({
      date,
      units: round2(entry.dailyUnitsMap.get(date) || 0),
      revenue: round2(entry.dailyRevenueMap.get(date) || 0),
    }));

    let lastSoldDate = null;
    let activeSellingDays = 0;
    let recentHalfRevenue = 0;
    let priorHalfRevenue = 0;

    for (const day of dailyUnits) {
      if (day.units > 0) {
        activeSellingDays += 1;
        lastSoldDate = day.date;
      }
      if (day.date >= halfSplitKey) {
        recentHalfRevenue += day.revenue;
      } else {
        priorHalfRevenue += day.revenue;
      }
    }

    const netUnitsSold = Math.max(0, round2(entry.grossUnitsSold - entry.returnedUnits));
    const netRevenue = Math.max(0, round2(entry.grossRevenue - entry.returnedRevenue));
    const daysSinceLastSale = lastSoldDate ? diffDays(lastSoldDate, toKey) : null;

    // Update category rollup
    if (!categoryMap.has(entry.category)) {
      categoryMap.set(entry.category, {
        category: entry.category,
        productCount: 0,
        totalUnitsSold: 0,
        totalRevenue: 0,
        currentStockUnits: 0,
        recentHalfRevenue: 0,
        priorHalfRevenue: 0,
      });
    }
    const cat = categoryMap.get(entry.category);
    cat.productCount += 1;
    cat.totalUnitsSold += netUnitsSold;
    cat.totalRevenue += netRevenue;
    cat.currentStockUnits += Math.max(0, entry.currentStock);
    cat.recentHalfRevenue += recentHalfRevenue;
    cat.priorHalfRevenue += priorHalfRevenue;

    return {
      productId: entry.productId,
      name: entry.name,
      category: entry.category,
      price: round2(entry.price),
      unit: entry.unit,
      currentStock: round2(entry.currentStock),
      reorderLevel: round2(entry.reorderLevel),
      estimatedUnitCost: entry.estimatedUnitCost,
      policyLeadTimeDays: entry.policyLeadTimeDays,
      policySafetyStock: entry.policySafetyStock,
      policyMoq: entry.policyMoq,
      hasDecimalQuantities: entry.hasDecimalQuantities,
      grossUnitsSold: round2(entry.grossUnitsSold),
      returnedUnits: round2(entry.returnedUnits),
      netUnitsSold,
      grossRevenue: round2(entry.grossRevenue),
      netRevenue,
      activeSellingDays,
      lastSoldDate,
      daysSinceLastSale,
      dailyUnits,
    };
  });

  const categories = Array.from(categoryMap.values())
    .map((c) => {
      const growthPercent =
        c.priorHalfRevenue > 0
          ? round2(((c.recentHalfRevenue - c.priorHalfRevenue) / c.priorHalfRevenue) * 100)
          : c.recentHalfRevenue > 0
            ? 100
            : 0;
      return {
        ...c,
        totalUnitsSold: round2(c.totalUnitsSold),
        totalRevenue: round2(c.totalRevenue),
        recentHalfRevenue: round2(c.recentHalfRevenue),
        priorHalfRevenue: round2(c.priorHalfRevenue),
        growthPercent,
      };
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue);

  return {
    range: {
      from: fromKey,
      to: toKey,
      lookbackDays,
      activeStartDate: activeStartKey,
      activeSpanDays,
      hasInvoices: Boolean(firstInvoiceKey),
      includeReturns,
      totalInvoicesInWindow: (invoices || []).length,
    },
    dailySeries,
    activeDailySeries,
    weekdayStats,
    products: productRecords,
    categories,
  };
}

module.exports = {
  aggregateSalesAndInventory,
};
