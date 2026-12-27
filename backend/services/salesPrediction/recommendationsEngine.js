const { round2 } = require("./dateUtils");

const formatINR = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/**
 * Generate prioritized Stock Management and Sales Management recommendations.
 */
function buildRecommendations({
  classifiedProducts,
  businessForecast,
  weekdayStats,
  categories,
  horizonDays,
}) {
  const stockSuggestions = [];
  const salesSuggestions = [];

  const urgentRestock = classifiedProducts
    .filter((p) => p.stockHealth === "OUT_OF_STOCK" || p.stockHealth === "CRITICAL_LOW")
    .filter((p) => p.predictedUpcomingDemand > 0 || p.abcClass !== "C")
    .sort((a, b) => b.predictedRevenue - a.predictedRevenue);

  if (urgentRestock.length > 0) {
    const totalUrgentUnits = urgentRestock.reduce((s, p) => s + p.suggestedRestockQty, 0);
    const atRiskRev = round2(urgentRestock.reduce((s, p) => s + p.predictedRevenue, 0));
    const names = urgentRestock.slice(0, 3).map((p) => `${p.name} (+${p.suggestedRestockQty})`);
    stockSuggestions.push({
      id: "urgent-restock",
      type: "URGENT_RESTOCK",
      priority: "CRITICAL",
      title: `Order ${urgentRestock.length} low-stock item${urgentRestock.length > 1 ? "s" : ""} right away`,
      summary: `${names.join(", ")}${urgentRestock.length > 3 ? ` and ${urgentRestock.length - 3} more` : ""} are out of stock or likely to run out before a new delivery arrives.`,
      action: `Order about ${totalUrgentUnits} total units soon so you don't miss ${formatINR(atRiskRev)} in upcoming ${horizonDays}-day sales.`,
      metricLabel: "Sales at risk",
      metricValue: formatINR(atRiskRev),
      linkHref: "/purchases",
      linkLabel: "Order Stock",
      products: urgentRestock.slice(0, 6).map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.suggestedRestockQty,
      })),
    });
  }

  const upcomingReorders = classifiedProducts
    .filter((p) => p.stockHealth === "REORDER_SOON" && p.suggestedRestockQty > 0)
    .sort((a, b) => b.suggestedRestockQty - a.suggestedRestockQty);

  if (upcomingReorders.length > 0) {
    const totalUnits = upcomingReorders.reduce((s, p) => s + p.suggestedRestockQty, 0);
    stockSuggestions.push({
      id: "planned-reorder",
      type: "PLANNED_REORDER",
      priority: "HIGH",
      title: `Stock up on ${upcomingReorders.length} item${upcomingReorders.length > 1 ? "s" : ""} for the next ${horizonDays} days`,
      summary: `You have enough for today, but not enough to cover expected sales plus a safe extra buffer over the next ${horizonDays} days.`,
      action: `Plan to order ${totalUnits} units across ${upcomingReorders.slice(0, 3).map((p) => p.name).join(", ")} in your next supplier bill.`,
      metricLabel: "Suggested order",
      metricValue: `${totalUnits} units`,
      linkHref: "/procurement",
      linkLabel: "Plan Purchase",
      products: upcomingReorders.slice(0, 6).map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.suggestedRestockQty,
      })),
    });
  }

  const slowAndDead = classifiedProducts
    .filter((p) => (p.fsnClass === "SLOW" || p.fsnClass === "DEAD") && p.currentStock > 0)
    .sort((a, b) => b.tiedUpCapital - a.tiedUpCapital);

  if (slowAndDead.length > 0) {
    const capitalLocked = round2(slowAndDead.reduce((s, p) => s + p.tiedUpCapital, 0));
    const deadCount = slowAndDead.filter((p) => p.fsnClass === "DEAD").length;
    stockSuggestions.push({
      id: "freeze-overstock",
      type: "OVERSTOCK_FREEZE",
      priority: capitalLocked > 10000 ? "HIGH" : "MEDIUM",
      title: `Stop buying ${slowAndDead.length} slow or unsold item${slowAndDead.length > 1 ? "s" : ""} for now`,
      summary: `${deadCount} item${deadCount === 1 ? " has" : "s have"} zero recent sales and ${slowAndDead.length - deadCount} ${slowAndDead.length - deadCount === 1 ? "is" : "are"} selling very slowly (like ${slowAndDead.slice(0, 3).map((p) => p.name).join(", ")}).`,
      action: "Hold off on ordering more of these items until existing shelves clear out.",
      metricLabel: "Cash tied up",
      metricValue: formatINR(capitalLocked),
      linkHref: "/inventory",
      linkLabel: "Check Inventory",
      products: slowAndDead.slice(0, 6).map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.excessStockQty,
      })),
    });
  }

  const miscalibratedReorder = classifiedProducts.filter(
    (p) =>
      p.predictedUpcomingDemand > 0 &&
      p.recommendedReorderLevel > 0 &&
      Math.abs(p.reorderLevel - p.recommendedReorderLevel) / Math.max(1, p.recommendedReorderLevel) > 0.35
  );

  if (miscalibratedReorder.length > 0) {
    const sample = miscalibratedReorder.slice(0, 3).map(
      (p) => `${p.name} (${p.reorderLevel} → ${p.recommendedReorderLevel})`
    );
    stockSuggestions.push({
      id: "calibrate-reorder-levels",
      type: "REORDER_LEVEL_TUNING",
      priority: "OPPORTUNITY",
      title: `Update low-stock alert levels on ${miscalibratedReorder.length} item${miscalibratedReorder.length > 1 ? "s" : ""}`,
      summary: `Your saved low-stock alert levels don't match how fast these items actually sell: ${sample.join(", ")}.`,
      action: "Update these alert levels in Inventory so you get reminded at the right time.",
      metricLabel: "Items to update",
      metricValue: `${miscalibratedReorder.length} items`,
      linkHref: "/inventory",
      linkLabel: "Update Alerts",
      products: miscalibratedReorder.slice(0, 5).map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.recommendedReorderLevel,
      })),
    });
  }

  // --- Sales Management Suggestions ---
  const fastClassA = classifiedProducts
    .filter((p) => p.abcClass === "A" || p.fsnClass === "FAST")
    .sort((a, b) => b.netRevenue - a.netRevenue);

  if (slowAndDead.length > 0) {
    const capitalLocked = round2(slowAndDead.reduce((s, p) => s + p.tiedUpCapital, 0));
    const anchor = fastClassA[0];
    const slowSample = slowAndDead.slice(0, 3).map((p) => p.name).join(", ");
    salesSuggestions.push({
      id: "slow-mover-clearance",
      type: "SLOW_MOVER_CLEARANCE_BUNDLE",
      priority: "HIGH",
      title: `Clear ${slowAndDead.length} slow-moving items with combos or discounts`,
      summary: anchor
        ? `Bundle slow items (${slowSample}) with your popular "${anchor.name}", or offer a small 10–15% discount to move them faster.`
        : `These items (${slowSample}) are sitting on shelves without selling fast enough.`,
      action: `Selling even half of this extra stock puts ~${formatINR(capitalLocked * 0.5)} back in your pocket.`,
      metricLabel: "Cash you can free up",
      metricValue: formatINR(capitalLocked),
      linkHref: "/sales/new",
      linkLabel: "Create Offer Bill",
      products: slowAndDead.slice(0, 5).map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.currentStock,
      })),
    });
  }

  const activeWeekdays = weekdayStats.filter((w) => w.avgRevenue > 0);
  if (activeWeekdays.length >= 2) {
    const sorted = [...activeWeekdays].sort((a, b) => b.avgRevenue - a.avgRevenue);
    const peak = sorted[0];
    const trough = sorted[sorted.length - 1];
    if (peak.dayOfWeek !== trough.dayOfWeek && peak.avgRevenue > trough.avgRevenue * 1.2) {
      const liftPct = Math.round(((peak.avgRevenue - trough.avgRevenue) / Math.max(1, trough.avgRevenue)) * 100);
      salesSuggestions.push({
        id: "weekday-seasonality",
        type: "PEAK_DAY_CAMPAIGN",
        priority: "OPPORTUNITY",
        title: `Prepare for busy ${peak.fullLabel}s & boost quiet ${trough.fullLabel}s`,
        summary: `${peak.fullLabel}s bring in about ${formatINR(peak.avgRevenue)}/day (+${liftPct}% higher than ${trough.fullLabel}s at ${formatINR(trough.avgRevenue)}).`,
        action: `Keep your bestsellers fully stocked before ${peak.fullLabel}, and message customers with special deals on quiet ${trough.fullLabel}s.`,
        metricLabel: "Busy vs quiet gap",
        metricValue: `+${liftPct}%`,
        linkHref: "/whatsapp-agent",
        linkLabel: "Message Customers",
        products: [],
      });
    }
  }

  const totalPredRev = classifiedProducts.reduce((s, p) => s + p.predictedRevenue, 0);
  if (fastClassA.length > 0 && totalPredRev > 0) {
    const topThree = fastClassA.slice(0, 3);
    const topShare = Math.round(
      (topThree.reduce((s, p) => s + p.predictedRevenue, 0) / totalPredRev) * 100
    );
    const fragileTop = topThree.filter(
      (p) => p.stockHealth === "OUT_OF_STOCK" || p.stockHealth === "CRITICAL_LOW"
    );
    salesSuggestions.push({
      id: "class-a-protection",
      type: "REVENUE_CONCENTRATION_RISK",
      priority: fragileTop.length > 0 ? "CRITICAL" : "MEDIUM",
      title: `Your top ${topThree.length} products bring in ${topShare}% of expected sales`,
      summary: `${topThree.map((p) => p.name).join(", ")} are your biggest money-makers.${fragileTop.length ? ` Heads up: ${fragileTop.map((p) => p.name).join(", ")} are running low on stock!` : ""}`,
      action: fragileTop.length
        ? "Restock these top sellers first so you never have to turn away regular buyers."
        : "Keep plenty of these top sellers on display and suggest add-on items alongside them.",
      metricLabel: "Share of sales",
      metricValue: `${topShare}%`,
      linkHref: "/sales/new",
      linkLabel: "New Sale",
      products: topThree.map((p) => ({
        productId: p.productId,
        name: p.name,
        suggestedQty: p.suggestedRestockQty,
      })),
    });
  }

  const growingCat = categories.find((c) => c.growthPercent > 15 && c.totalRevenue > 0);
  if (growingCat) {
    salesSuggestions.push({
      id: "category-momentum",
      type: "CATEGORY_GROWTH_FOCUS",
      priority: "OPPORTUNITY",
      title: `"${growingCat.category}" sales are up +${growingCat.growthPercent}%`,
      summary: `Recent sales in ${growingCat.category} reached ${formatINR(growingCat.recentHalfRevenue)}, up from ${formatINR(growingCat.priorHalfRevenue)} earlier.`,
      action: "Keep a wider variety in this category and highlight it to repeat customers.",
      metricLabel: "Sales growth",
      metricValue: `+${growingCat.growthPercent}%`,
      linkHref: "/reports",
      linkLabel: "View Sales Reports",
      products: [],
    });
  }

  if (businessForecast.confidence === "LOW" && salesSuggestions.length === 0) {
    salesSuggestions.push({
      id: "build-history",
      type: "DATA_COLLECTION",
      priority: "OPPORTUNITY",
      title: "Keep billing daily to make predictions sharper",
      summary: "There are only a few billing days recorded so far, so this estimate uses your recent sales average.",
      action: "As you keep recording daily invoices with products attached, predictions will automatically spot weekday patterns and trends.",
      metricLabel: "Reliability",
      metricValue: "Early estimate",
      linkHref: "/sales/new",
      linkLabel: "Create Invoice",
      products: [],
    });
  }

  return {
    stockSuggestions,
    salesSuggestions,
  };
}

module.exports = {
  buildRecommendations,
};
