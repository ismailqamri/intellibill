const { round2, round4 } = require("./dateUtils");

const SERVICE_LEVEL_Z = {
  90: 1.2816,
  95: 1.6449,
  99: 2.3263,
};

/**
 * Syntetos-Boylan Approximation (SBA) of Croston's method for intermittent demand.
 * Updates expected demand size (z) and inter-demand interval (p) separately.
 */
function sbaIntermittentRate(dailyQuantities, alpha = 0.2) {
  const nonZeroIndices = [];
  for (let i = 0; i < dailyQuantities.length; i++) {
    if (dailyQuantities[i] > 0) nonZeroIndices.push(i);
  }
  if (!nonZeroIndices.length) return 0;

  if (nonZeroIndices.length === 1) {
    const span = Math.max(1, dailyQuantities.length);
    return dailyQuantities[nonZeroIndices[0]] / span;
  }

  let z = dailyQuantities[nonZeroIndices[0]];
  let p = Math.max(1, nonZeroIndices[1] - nonZeroIndices[0]);

  for (let k = 1; k < nonZeroIndices.length; k++) {
    const idx = nonZeroIndices[k];
    const interval = Math.max(1, idx - nonZeroIndices[k - 1]);
    z = alpha * dailyQuantities[idx] + (1 - alpha) * z;
    p = alpha * interval + (1 - alpha) * p;
  }

  // Account for trailing zero period since the last sale so dormant items decay appropriately
  const trailingSilence = dailyQuantities.length - 1 - nonZeroIndices[nonZeroIndices.length - 1];
  const effectiveInterval = Math.max(p, (p + trailingSilence) / 2);

  return Math.max(0, (1 - alpha / 2) * (z / Math.max(1, effectiveInterval)));
}

/**
 * Exponentially weighted daily rate with gentle clamped trend for steady/regular sellers.
 */
function regularDemandRate(dailyQuantities, alpha = 0.22) {
  if (!dailyQuantities.length) return 0;
  let ewma = dailyQuantities[0];
  for (let i = 1; i < dailyQuantities.length; i++) {
    ewma = alpha * dailyQuantities[i] + (1 - alpha) * ewma;
  }

  const split = Math.floor(dailyQuantities.length / 2);
  if (split >= 3) {
    const firstMean =
      dailyQuantities.slice(0, split).reduce((s, v) => s + v, 0) / split;
    const secondMean =
      dailyQuantities.slice(split).reduce((s, v) => s + v, 0) /
      Math.max(1, dailyQuantities.length - split);
    if (firstMean > 0) {
      const ratio = Math.max(0.75, Math.min(1.35, secondMean / firstMean));
      return Math.max(0, ewma * (0.7 + 0.3 * ratio));
    }
  }
  return Math.max(0, ewma);
}

/**
 * Predict upcoming unit demand, safety stock, stock-to-keep, and restock quantities for a product.
 */
function predictProductStock(
  product,
  { horizonDays = 30, defaultLeadTimeDays = 7, serviceLevel = 95, activeSpanDays = 30 } = {}
) {
  const dailyQuantities = (product.dailyUnits || []).map((d) => d.units);
  const n = Math.max(1, dailyQuantities.length, activeSpanDays);
  const nonZeroCount = product.activeSellingDays || dailyQuantities.filter((q) => q > 0).length;

  let demandPattern = "ZERO";
  let method = "NONE";
  let predictedDailyDemand = 0;

  if (nonZeroCount > 0 && product.netUnitsSold > 0) {
    const frequency = nonZeroCount / n;
    if (nonZeroCount >= 5 && frequency >= 0.3) {
      demandPattern = "REGULAR";
      method = "EWMA_TREND";
      predictedDailyDemand = regularDemandRate(dailyQuantities);
    } else {
      demandPattern = "INTERMITTENT";
      method = "CROSTON_SBA";
      predictedDailyDemand = sbaIntermittentRate(dailyQuantities);
    }
  }

  const meanDaily = dailyQuantities.length
    ? dailyQuantities.reduce((s, v) => s + v, 0) / dailyQuantities.length
    : 0;
  const variance =
    dailyQuantities.length > 1
      ? dailyQuantities.reduce((s, v) => s + (v - meanDaily) ** 2, 0) / (dailyQuantities.length - 1)
      : 0;
  const dailyStdDev = Math.sqrt(Math.max(0, variance));

  const effectiveLeadTimeDays =
    product.policyLeadTimeDays !== null && product.policyLeadTimeDays !== undefined
      ? Math.max(1, product.policyLeadTimeDays)
      : Math.max(1, defaultLeadTimeDays);

  const currentStock = Math.max(0, product.currentStock);
  const allowDecimal =
    Boolean(product.hasDecimalQuantities) ||
    (product.dailyUnits || []).some((d) => !Number.isInteger(Number(d.units || 0))) ||
    !Number.isInteger(currentStock);

  const zScore = SERVICE_LEVEL_Z[serviceLevel] || SERVICE_LEVEL_Z[95];
  const rawUpcomingDemand = predictedDailyDemand * horizonDays;
  const predictedUpcomingDemand = allowDecimal
    ? round2(rawUpcomingDemand)
    : Math.round(rawUpcomingDemand);
  const leadTimeDemand = round2(predictedDailyDemand * effectiveLeadTimeDays);

  const rawSafety = zScore * dailyStdDev * Math.sqrt(effectiveLeadTimeDays);
  const statisticalSafety = allowDecimal ? round2(rawSafety) : Math.ceil(rawSafety);
  const safetyStockRecommended =
    product.policySafetyStock !== null && product.policySafetyStock !== undefined
      ? Math.max(statisticalSafety, allowDecimal ? round2(product.policySafetyStock) : Math.ceil(product.policySafetyStock))
      : predictedDailyDemand > 0
        ? allowDecimal
          ? round2(Math.max(0.1, statisticalSafety))
          : Math.max(1, statisticalSafety)
        : 0;

  const recommendedStockToKeep =
    predictedDailyDemand > 0
      ? allowDecimal
        ? round2(predictedUpcomingDemand + safetyStockRecommended)
        : Math.max(1, predictedUpcomingDemand + safetyStockRecommended)
      : 0;

  const rawRestock = Math.max(0, recommendedStockToKeep - currentStock);
  const moqAdjusted =
    rawRestock > 0 && product.policyMoq
      ? Math.max(rawRestock, allowDecimal ? round2(product.policyMoq) : Math.ceil(product.policyMoq))
      : rawRestock;
  const suggestedRestockQty = allowDecimal ? round2(moqAdjusted) : Math.ceil(moqAdjusted);
  const excessStockQty = Math.max(
    0,
    allowDecimal
      ? round2(currentStock - recommendedStockToKeep)
      : Math.round(currentStock - recommendedStockToKeep)
  );

  const daysOfStockLeft =
    predictedDailyDemand > 0 ? Math.round(currentStock / predictedDailyDemand) : null;

  const predictedRevenue = round2(predictedUpcomingDemand * Math.max(0, product.price));
  const recommendedReorderLevel = allowDecimal
    ? round2(leadTimeDemand + safetyStockRecommended)
    : Math.ceil(leadTimeDemand + safetyStockRecommended);

  return {
    demandPattern,
    forecastMethod: method,
    allowDecimalUnits: allowDecimal,
    predictedDailyDemand: round4(predictedDailyDemand),
    predictedUpcomingDemand,
    leadTimeDays: effectiveLeadTimeDays,
    leadTimeDemand,
    safetyStockRecommended,
    recommendedStockToKeep,
    recommendedReorderLevel,
    suggestedRestockQty,
    excessStockQty,
    daysOfStockLeft,
    predictedRevenue,
  };
}

module.exports = {
  sbaIntermittentRate,
  regularDemandRate,
  predictProductStock,
};
