const { aggregateSalesAndInventory } = require("./dataAggregator");
const { forecastBusinessSales } = require("./forecastModel");
const { predictProductStock } = require("./stockPredictor");
const { classifyProducts } = require("./inventoryClassifier");
const { buildRecommendations } = require("./recommendationsEngine");
const { round2 } = require("./dateUtils");

/**
 * Compute complete sales & stock predictions, FSN/ABC classifications, and recommendations.
 */
async function getSalesPredictionOverview(
  ownerId,
  {
    lookbackDays = 90,
    horizonDays = 30,
    leadTimeDays = 7,
    serviceLevel = 95,
    includeReturns = true,
    now = new Date(),
  } = {},
  models = {}
) {
  const aggregated = await aggregateSalesAndInventory(
    ownerId,
    { lookbackDays, includeReturns, now },
    models
  );

  const businessForecast = forecastBusinessSales(
    aggregated.activeDailySeries,
    horizonDays,
    aggregated.range.to
  );

  const predictedProducts = aggregated.products.map((product) => ({
    ...product,
    ...predictProductStock(product, {
      horizonDays,
      defaultLeadTimeDays: leadTimeDays,
      serviceLevel,
      activeSpanDays: aggregated.range.activeSpanDays,
    }),
  }));

  const classifiedProducts = classifyProducts(predictedProducts, {
    horizonDays,
    activeSpanDays: aggregated.range.activeSpanDays,
  }).sort((a, b) => {
    const rank = { OUT_OF_STOCK: 0, CRITICAL_LOW: 1, REORDER_SOON: 2, OVERSTOCKED: 3, HEALTHY: 4 };
    const healthDiff = (rank[a.stockHealth] ?? 5) - (rank[b.stockHealth] ?? 5);
    if (healthDiff !== 0) return healthDiff;
    return b.predictedRevenue - a.predictedRevenue || b.tiedUpCapital - a.tiedUpCapital;
  });

  const { stockSuggestions, salesSuggestions } = buildRecommendations({
    classifiedProducts,
    businessForecast,
    weekdayStats: aggregated.weekdayStats,
    categories: aggregated.categories,
    horizonDays,
  });

  // Category forecast rollup
  const categoryForecastMap = new Map();
  for (const p of classifiedProducts) {
    if (!categoryForecastMap.has(p.category)) {
      categoryForecastMap.set(p.category, {
        category: p.category,
        predictedRevenue: 0,
        predictedUnits: 0,
        suggestedRestockUnits: 0,
        slowOrDeadCount: 0,
      });
    }
    const row = categoryForecastMap.get(p.category);
    row.predictedRevenue += p.predictedRevenue;
    row.predictedUnits += p.predictedUpcomingDemand;
    row.suggestedRestockUnits += p.suggestedRestockQty;
    if (p.fsnClass === "SLOW" || p.fsnClass === "DEAD") {
      row.slowOrDeadCount += 1;
    }
  }

  const categories = aggregated.categories.map((cat) => {
    const f = categoryForecastMap.get(cat.category) || {};
    return {
      ...cat,
      predictedRevenue: round2(f.predictedRevenue || 0),
      predictedUnits: round2(f.predictedUnits || 0),
      suggestedRestockUnits: Math.ceil(f.suggestedRestockUnits || 0),
      slowOrDeadCount: f.slowOrDeadCount || 0,
    };
  });

  const restockProducts = classifiedProducts.filter((p) => p.suggestedRestockQty > 0);
  const slowMovingProducts = classifiedProducts.filter((p) => p.fsnClass === "SLOW");
  const deadStockProducts = classifiedProducts.filter((p) => p.fsnClass === "DEAD" && p.currentStock > 0);
  const fastMovingProducts = classifiedProducts.filter((p) => p.fsnClass === "FAST");

  const kpis = {
    predictedRevenue: businessForecast.predictedTotalRevenue,
    lowerRevenueBound: businessForecast.lowerTotalRevenue,
    upperRevenueBound: businessForecast.upperTotalRevenue,
    growthPercent: businessForecast.growthPercent,
    predictedInvoices: businessForecast.predictedTotalInvoices,
    avgOrderValue: businessForecast.avgOrderValue,
    totalUnitsToRestock: restockProducts.reduce((s, p) => s + p.suggestedRestockQty, 0),
    productsNeedingRestock: restockProducts.length,
    criticalLowCount: classifiedProducts.filter(
      (p) => p.stockHealth === "OUT_OF_STOCK" || p.stockHealth === "CRITICAL_LOW"
    ).length,
    slowMovingCount: slowMovingProducts.length,
    deadStockCount: deadStockProducts.length,
    fastMovingCount: fastMovingProducts.length,
    slowAndDeadCapital: round2(
      classifiedProducts.reduce((s, p) => s + p.tiedUpCapital, 0)
    ),
  };

  return {
    generatedAt: now.toISOString(),
    parameters: { lookbackDays, horizonDays, leadTimeDays, serviceLevel, includeReturns },
    range: aggregated.range,
    kpis,
    businessForecast,
    weekdayStats: aggregated.weekdayStats,
    categories,
    stockSuggestions,
    salesSuggestions,
    products: classifiedProducts.map(({ dailyUnits, ...rest }) => ({
      ...rest,
      recentDailyUnits: dailyUnits.slice(-14),
    })),
  };
}

/**
 * Retrieve detailed daily history and prediction curve for a single product.
 */
async function getProductSalesPrediction(ownerId, productId, options = {}, models = {}) {
  const horizonDays = options.horizonDays || 30;
  const leadTimeDays = options.leadTimeDays || 7;
  const serviceLevel = options.serviceLevel || 95;
  const aggregated = await aggregateSalesAndInventory(ownerId, options, models);
  if (!aggregated.products.some((p) => p.productId === String(productId))) {
    return null;
  }

  const predictedProducts = aggregated.products.map((p) => ({
    ...p,
    ...predictProductStock(p, {
      horizonDays,
      defaultLeadTimeDays: leadTimeDays,
      serviceLevel,
      activeSpanDays: aggregated.range.activeSpanDays,
    }),
  }));

  const classified = classifyProducts(predictedProducts, {
    horizonDays,
    activeSpanDays: aggregated.range.activeSpanDays,
  });
  const target = classified.find((p) => p.productId === String(productId));

  return {
    generatedAt: (options.now || new Date()).toISOString(),
    range: aggregated.range,
    product: target,
  };
}

module.exports = {
  getSalesPredictionOverview,
  getProductSalesPrediction,
};
