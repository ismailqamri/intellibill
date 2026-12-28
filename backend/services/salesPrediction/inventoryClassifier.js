const { round2 } = require("./dateUtils");

/**
 * Classify products along ABC (revenue Pareto), FSN (movement velocity), and Stock Health.
 */
function classifyProducts(enrichedProducts, { horizonDays = 30, activeSpanDays = 30 } = {}) {
  const totalRevenue = enrichedProducts.reduce((sum, p) => sum + p.netRevenue, 0);

  // Sort descending by revenue for ABC Pareto assignment
  const byRevenue = [...enrichedProducts].sort((a, b) => b.netRevenue - a.netRevenue);
  const abcById = new Map();
  let cumulative = 0;

  for (const item of byRevenue) {
    if (totalRevenue <= 0 || item.netRevenue <= 0) {
      abcById.set(item.productId, "C");
      continue;
    }
    const priorShare = cumulative / totalRevenue;
    cumulative += item.netRevenue;
    if (priorShare < 0.8) {
      abcById.set(item.productId, "A");
    } else if (priorShare < 0.95) {
      abcById.set(item.productId, "B");
    } else {
      abcById.set(item.productId, "C");
    }
  }

  return enrichedProducts.map((p) => {
    const abcClass = abcById.get(p.productId) || "C";
    const totalPool = Math.max(1, p.currentStock + p.netUnitsSold);
    const turnoverRatio = round2(p.netUnitsSold / totalPool);
    const frequency = p.activeSellingDays / Math.max(1, activeSpanDays);

    let fsnClass = "STEADY";
    let fsnReason = "Sells steadily from time to time.";

    if (p.netUnitsSold <= 0) {
      fsnClass = "DEAD";
      fsnReason =
        p.currentStock > 0
          ? `Has not sold at all in the last ${activeSpanDays} days, with ${p.currentStock} ${p.unit} sitting on the shelf.`
          : "Has not sold recently and has 0 stock on hand.";
    } else if (
      turnoverRatio < 0.2 ||
      (p.daysOfStockLeft !== null && p.daysOfStockLeft > 90) ||
      (p.daysSinceLastSale !== null && p.daysSinceLastSale > 30 && p.activeSellingDays <= 2)
    ) {
      fsnClass = "SLOW";
      fsnReason =
        p.daysOfStockLeft !== null && p.daysOfStockLeft > 90
          ? `Current stock will last over ${Math.round(p.daysOfStockLeft)} days at the current selling pace.`
          : p.daysSinceLastSale !== null && p.daysSinceLastSale > 30
            ? `Last sold ${p.daysSinceLastSale} days ago (${p.netUnitsSold} ${p.unit} sold in total).`
            : `Selling slowly compared to how much stock you are holding (${Math.round(turnoverRatio * 100)}% sold through).`;
    } else if (
      (p.activeSellingDays >= Math.max(3, Math.floor(activeSpanDays * 0.2)) || turnoverRatio >= 0.55) &&
      (p.daysSinceLastSale === null || p.daysSinceLastSale <= 14)
    ) {
      fsnClass = "FAST";
      fsnReason = `Sells fast — bought on ${p.activeSellingDays} separate days with strong turnover.`;
    }

    let stockHealth = "HEALTHY";
    if (p.currentStock <= 0) {
      stockHealth = p.predictedUpcomingDemand > 0 ? "OUT_OF_STOCK" : "OUT_OF_STOCK";
    } else if (
      (p.daysOfStockLeft !== null && p.daysOfStockLeft <= p.leadTimeDays) ||
      (p.currentStock <= p.reorderLevel && p.predictedUpcomingDemand > 0)
    ) {
      stockHealth = "CRITICAL_LOW";
    } else if (p.suggestedRestockQty > 0) {
      stockHealth = "REORDER_SOON";
    } else if (
      ((fsnClass === "SLOW" || fsnClass === "DEAD") && p.currentStock > 0) ||
      (p.daysOfStockLeft !== null && p.daysOfStockLeft > horizonDays * 2 && p.excessStockQty > 0)
    ) {
      stockHealth = "OVERSTOCKED";
    }

    const unitCostBasis = p.estimatedUnitCost !== null ? p.estimatedUnitCost : round2(p.price * 0.75);
    const unitCostSource = p.estimatedUnitCost !== null ? "PURCHASE_COST" : "ESTIMATED_MRP_75PCT";
    const stockValue = round2(p.currentStock * unitCostBasis);
    const tiedUpCapital = fsnClass === "SLOW" || fsnClass === "DEAD" ? stockValue : 0;

    return {
      ...p,
      abcClass,
      fsnClass,
      fsnReason,
      turnoverRatio,
      sellingFrequencyPercent: round2(frequency * 100),
      stockHealth,
      stockValue,
      tiedUpCapital,
      unitCostSource,
    };
  });
}

module.exports = {
  classifyProducts,
};
