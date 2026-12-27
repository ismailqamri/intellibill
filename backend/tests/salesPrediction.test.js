const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "sales-prediction-test-secret";

const {
  forecastBusinessSales,
  fitRidgeRegression,
  fitHoltWintersWeekday,
} = require("../services/salesPrediction/forecastModel");
const {
  predictProductStock,
  sbaIntermittentRate,
} = require("../services/salesPrediction/stockPredictor");
const { classifyProducts } = require("../services/salesPrediction/inventoryClassifier");
const { getSalesPredictionOverview } = require("../services/salesPrediction");
const { createSalesPredictionController } = require("../controllers/salesPredictionController");
const { createSalesPredictionRouter } = require("../routes/salesPredictionRoutes");
const { shiftDateKey, weekdayOfKey } = require("../services/salesPrediction/dateUtils");
const { requirePermission } = require("../middleware/rbacMiddleware");

function buildDailySeries(days = 45, startDate = "2026-01-01") {
  return Array.from({ length: days }, (_, i) => {
    const date = shiftDateKey(startDate, i);
    const dow = weekdayOfKey(date);
    const weekendBoost = dow === 5 || dow === 6 ? 1.45 : 1.0;
    const netRevenue = Math.round((2000 + i * 45) * weekendBoost);
    return {
      date,
      dayOfWeek: dow,
      grossRevenue: netRevenue,
      taxableRevenue: Math.round(netRevenue / 1.18),
      returnsAmount: 0,
      netRevenue,
      invoiceCount: dow === 5 || dow === 6 ? 6 : 4,
      unitsSold: 10 + (i % 5),
    };
  });
}

function makeChainableQuery(result) {
  const chain = {
    sort() { return chain; },
    limit() { return chain; },
    select() { return chain; },
    maxTimeMS() { return chain; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
  return chain;
}

test("forecastBusinessSales selects a model with backtest metrics and valid bounds", () => {
  const series = buildDailySeries(45, "2026-01-01");
  const lastDate = series[series.length - 1].date;
  const result = forecastBusinessSales(series, 14, lastDate);

  assert.ok(["RIDGE_REGRESSION", "HOLT_WINTERS_DAMPED"].includes(result.selectedModel));
  assert.equal(result.dailyForecast.length, 14);
  assert.equal(result.historicalWithFit.length, 45);
  assert.ok(result.predictedTotalRevenue > 0);
  assert.ok(result.metrics.evaluationDays > 0);
  assert.ok(Number.isFinite(result.metrics.mae));

  for (const day of result.dailyForecast) {
    assert.ok(day.predictedRevenue >= 0);
    assert.ok(day.lowerBound <= day.predictedRevenue);
    assert.ok(day.upperBound >= day.predictedRevenue);
  }
});

test("fitRidgeRegression and fitHoltWintersWeekday handle short/sparse fallback cleanly", () => {
  const emptyResult = forecastBusinessSales([], 7, "2026-02-01");
  assert.equal(emptyResult.selectedModel, "RUN_RATE_EMPTY");
  assert.equal(emptyResult.confidence, "LOW");
  assert.equal(emptyResult.predictedTotalRevenue, 0);
  assert.equal(emptyResult.dailyForecast.length, 7);

  const shortSeries = buildDailySeries(5, "2026-02-01");
  assert.equal(fitHoltWintersWeekday(shortSeries), null);
  assert.equal(fitRidgeRegression(shortSeries), null);
  const shortForecast = forecastBusinessSales(shortSeries, 7, "2026-02-05");
  assert.equal(shortForecast.selectedModel, "WEIGHTED_RUN_RATE");
  assert.ok(shortForecast.predictedTotalRevenue > 0);
});

test("stockPredictor handles regular vs intermittent Croston/SBA demand and calculates stock to keep", () => {
  const regularDaily = Array.from({ length: 30 }, (_, i) => ({
    date: shiftDateKey("2026-01-01", i),
    units: i % 3 === 0 ? 4 : 2,
    revenue: 1000,
  }));

  const regularPred = predictProductStock(
    {
      productId: "p1",
      name: "Thermal Paper Rolls",
      price: 500,
      currentStock: 10,
      reorderLevel: 15,
      netUnitsSold: 80,
      activeSellingDays: 30,
      policyLeadTimeDays: null,
      policySafetyStock: null,
      policyMoq: null,
      dailyUnits: regularDaily,
    },
    { horizonDays: 30, defaultLeadTimeDays: 7, serviceLevel: 95, activeSpanDays: 30 }
  );

  assert.equal(regularPred.demandPattern, "REGULAR");
  assert.equal(regularPred.forecastMethod, "EWMA_TREND");
  assert.ok(regularPred.predictedDailyDemand > 1.5);
  assert.ok(regularPred.recommendedStockToKeep > regularPred.predictedUpcomingDemand);
  assert.ok(regularPred.suggestedRestockQty > 0);
  assert.ok(regularPred.daysOfStockLeft !== null && regularPred.daysOfStockLeft < 10);

  // Intermittent demand: sold 5 units every 10 days
  const intermittentDaily = Array.from({ length: 30 }, (_, i) => ({
    date: shiftDateKey("2026-01-01", i),
    units: i === 5 || i === 15 || i === 25 ? 5 : 0,
    revenue: 0,
  }));
  const rate = sbaIntermittentRate(intermittentDaily.map((d) => d.units));
  assert.ok(rate > 0.2 && rate < 1.0);

  const intermittentPred = predictProductStock(
    {
      productId: "p2",
      name: "Barcode Printer",
      price: 4200,
      currentStock: 50,
      reorderLevel: 5,
      netUnitsSold: 15,
      activeSellingDays: 3,
      policyLeadTimeDays: null,
      policySafetyStock: null,
      policyMoq: null,
      dailyUnits: intermittentDaily,
    },
    { horizonDays: 30, defaultLeadTimeDays: 7, serviceLevel: 95, activeSpanDays: 30 }
  );
  assert.equal(intermittentPred.demandPattern, "INTERMITTENT");
  assert.equal(intermittentPred.forecastMethod, "CROSTON_SBA");
  assert.equal(intermittentPred.suggestedRestockQty, 0);
  assert.ok(intermittentPred.excessStockQty > 0);
  assert.equal(Number.isInteger(regularPred.predictedUpcomingDemand), true);

  // Decimal billed quantities should preserve decimals in predictions
  const decimalDaily = Array.from({ length: 30 }, (_, i) => ({
    date: shiftDateKey("2026-01-01", i),
    units: i % 2 === 0 ? 1.25 : 0.75,
    revenue: 100,
  }));
  const decimalPred = predictProductStock(
    {
      productId: "p3",
      name: "Loose Rice (kg)",
      price: 80,
      currentStock: 5.5,
      reorderLevel: 5,
      netUnitsSold: 30,
      activeSellingDays: 30,
      hasDecimalQuantities: true,
      policyLeadTimeDays: null,
      policySafetyStock: null,
      policyMoq: null,
      dailyUnits: decimalDaily,
    },
    { horizonDays: 30, defaultLeadTimeDays: 7, serviceLevel: 95, activeSpanDays: 30 }
  );
  assert.equal(decimalPred.allowDecimalUnits, true);
  assert.ok(!Number.isInteger(decimalPred.safetyStockRecommended) || !Number.isInteger(decimalPred.recommendedStockToKeep));
});

test("classifyProducts accurately identifies FAST, SLOW, DEAD stock and ABC tiers", () => {
  const products = [
    {
      productId: "fastA",
      name: "Fast Seller",
      category: "Consumables",
      price: 1000,
      unit: "box",
      currentStock: 5,
      reorderLevel: 10,
      estimatedUnitCost: 700,
      netUnitsSold: 90,
      netRevenue: 90000,
      activeSellingDays: 24,
      daysSinceLastSale: 1,
      leadTimeDays: 7,
      predictedUpcomingDemand: 60,
      suggestedRestockQty: 65,
      excessStockQty: 0,
      daysOfStockLeft: 2.5,
    },
    {
      productId: "slowC",
      name: "Slow Item",
      category: "Hardware",
      price: 2000,
      unit: "pcs",
      currentStock: 40,
      reorderLevel: 5,
      estimatedUnitCost: 1500,
      netUnitsSold: 2,
      netRevenue: 4000,
      activeSellingDays: 2,
      daysSinceLastSale: 35,
      leadTimeDays: 7,
      predictedUpcomingDemand: 1,
      suggestedRestockQty: 0,
      excessStockQty: 38,
      daysOfStockLeft: 600,
    },
    {
      productId: "deadC",
      name: "Dead Item",
      category: "Hardware",
      price: 500,
      unit: "pcs",
      currentStock: 20,
      reorderLevel: 5,
      estimatedUnitCost: null,
      netUnitsSold: 0,
      netRevenue: 0,
      activeSellingDays: 0,
      daysSinceLastSale: null,
      leadTimeDays: 7,
      predictedUpcomingDemand: 0,
      suggestedRestockQty: 0,
      excessStockQty: 20,
      daysOfStockLeft: null,
    },
  ];

  const classified = classifyProducts(products, { horizonDays: 30, activeSpanDays: 45 });
  const fast = classified.find((p) => p.productId === "fastA");
  const slow = classified.find((p) => p.productId === "slowC");
  const dead = classified.find((p) => p.productId === "deadC");

  assert.equal(fast.abcClass, "A");
  assert.equal(fast.fsnClass, "FAST");
  assert.equal(fast.stockHealth, "CRITICAL_LOW");

  assert.equal(slow.fsnClass, "SLOW");
  assert.equal(slow.stockHealth, "OVERSTOCKED");
  assert.equal(slow.tiedUpCapital, 40 * 1500);

  assert.equal(dead.fsnClass, "DEAD");
  assert.equal(dead.stockHealth, "OVERSTOCKED");
  assert.equal(dead.unitCostSource, "ESTIMATED_MRP_75PCT");
  assert.equal(dead.tiedUpCapital, 20 * 375);
});

test("getSalesPredictionOverview excludes cancelled invoices, nets returns, and generates suggestions", async () => {
  const p1 = new mongoose.Types.ObjectId();
  const p2 = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const now = new Date("2026-03-31T10:00:00.000Z");

  const fakeInvoices = [
    {
      invoiceDate: new Date("2026-03-10T08:00:00.000Z"),
      status: "ISSUED",
      cancelledAt: null,
      grandTotal: 10000,
      taxableAmount: 8474.58,
      items: [{ product: p1, productName: "Printer", quantity: 5, rate: 2000, amount: 10000 }],
    },
    {
      invoiceDate: new Date("2026-03-20T08:00:00.000Z"),
      status: "CANCELLED",
      cancelledAt: new Date("2026-03-21T08:00:00.000Z"),
      grandTotal: 50000,
      taxableAmount: 42372.88,
      items: [{ product: p2, productName: "Scanner", quantity: 25, rate: 2000, amount: 50000 }],
    },
  ];

  const fakeProducts = [
    { _id: p1, name: "Printer", category: "POS", price: 2000, stock: 1, reorderLevel: 5, unit: "pcs" },
    { _id: p2, name: "Scanner", category: "POS", price: 2000, stock: 15, reorderLevel: 5, unit: "pcs" },
  ];

  const fakeReturns = [
    {
      createdAt: new Date("2026-03-12T08:00:00.000Z"),
      totalAmount: 2000,
      items: [{ product: p1, quantity: 1, amount: 2000 }],
    },
  ];

  const overview = await getSalesPredictionOverview(
    String(ownerId),
    { lookbackDays: 30, horizonDays: 30, leadTimeDays: 7, serviceLevel: 95, includeReturns: true, now },
    {
      InvoiceModel: { find: () => makeChainableQuery(fakeInvoices) },
      ProductModel: { find: () => makeChainableQuery(fakeProducts) },
      SalesReturnModel: { find: () => makeChainableQuery(fakeReturns) },
      PurchaseModel: { find: () => makeChainableQuery([]) },
      PolicyModel: { find: () => makeChainableQuery([]) },
    }
  );

  const printer = overview.products.find((p) => p.productId === String(p1));
  const scanner = overview.products.find((p) => p.productId === String(p2));

  // Gross 5 minus 1 returned = 4 net units; cancelled invoice for scanner excluded => 0 units sold (DEAD)
  assert.equal(printer.netUnitsSold, 4);
  assert.equal(printer.netRevenue, 8000);
  assert.equal(scanner.netUnitsSold, 0);
  assert.equal(scanner.fsnClass, "DEAD");
  assert.ok(overview.stockSuggestions.length > 0);
  assert.ok(overview.salesSuggestions.length > 0);
});

test("salesPrediction router enforces RBAC (admin/manager allowed, staff 403, unauth 401) and validates params", async () => {
  const controller = createSalesPredictionController({
    getOverviewService: async () => ({ ok: true }),
    getProductService: async (_owner, id) => ({ productId: id }),
  });

  const fakeAuth = (req, res, next) => {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, message: "Not authorized" });
    }
    req.user = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    return next();
  };

  const app = express();
  app.use(
    "/api/sales-prediction",
    createSalesPredictionRouter({
      authMiddleware: fakeAuth,
      permissionMiddleware: requirePermission("reports:read"),
      controllers: controller,
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/sales-prediction`;

  try {
    const unauth = await fetch(`${baseUrl}/overview`);
    assert.equal(unauth.status, 401);

    const staffToken = jwt.sign({ id: "u1", role: "staff" }, process.env.JWT_SECRET);
    const staffRes = await fetch(`${baseUrl}/overview`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.equal(staffRes.status, 403);

    const managerToken = jwt.sign({ id: "u2", role: "manager" }, process.env.JWT_SECRET);
    const managerRes = await fetch(`${baseUrl}/overview?horizonDays=30&lookbackDays=90`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(managerRes.status, 200);

    const badHorizon = await fetch(`${baseUrl}/overview?horizonDays=45`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(badHorizon.status, 400);

    const badId = await fetch(`${baseUrl}/products/not-an-id`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(badId.status, 400);
  } finally {
    server.close();
  }
});
