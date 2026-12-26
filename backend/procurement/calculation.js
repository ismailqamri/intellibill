const { forecastProduct } = require('./forecastEngine');

// Suppress only machine-precision residue, not meaningful fractional demand.
function closeEnough(left, right, cap = 1e-10) {
    return Math.abs(left - right) <= Math.min(cap, Number.EPSILON * Math.max(Math.abs(left), Math.abs(right), Number.MIN_VALUE) * 4);
}
function purchaseGap(target, stock) {
    return closeEnough(target, stock) ? 0 : Math.max(0, target - stock);
}
function roundToPack(quantity, packSize) {
    const scaledPack = Math.round(packSize * 1000000);
    const ratio = quantity * 1000000 / scaledPack, nearest = Math.round(ratio);
    const packs = closeEnough(ratio, nearest, 1e-8) ? nearest : Math.ceil(ratio);
    return packs * scaledPack / 1000000;
}
function coverage(stock, daily) {
    let consumed = 0;
    for (let i = 0; i < daily.length; i++) {
        const next = consumed + daily[i].quantity;
        if (purchaseGap(next, stock) > 0) {
            // Fractional days assume uniform consumption within the first shortage day.
            const days = i + Math.max(0, Math.min(1, (stock - consumed) / daily[i].quantity));
            return { status: 'ESTIMATED', days, horizonDays: daily.length, firstShortageDay: i + 1,
                explanation: 'Cumulative predicted daily demand consumes current stock; fractional coverage assumes uniform consumption within the first shortage day.' };
        }
        consumed = next;
    }
    return { status: 'AT_LEAST', days: daily.length, horizonDays: daily.length, firstShortageDay: null,
        explanation: 'Recorded stock covers the evaluated daily demand. Coverage beyond this period is unknown; this is a lower bound, not infinite stock.' };
}
function reliability(forecast) {
    if (!forecast || forecast.status !== 'READY') return { status: 'INSUFFICIENT_DATA', observations: forecast?.observationsUsed ?? 0, evaluationSamples: 0, evaluationWindows: 0, mae: null, flags: forecast?.dataQuality.flags || [], explanation: 'No reliable purchase quantity can be calculated from the available inputs.' };
    const evaluation = forecast.backtest;
    return { status: evaluation?.status !== 'EVALUATED' ? 'LIMITED_EVALUATION' : forecast.dataQuality.flags.length ? 'EVALUATED_WITH_WARNINGS' : 'EVALUATED',
        observations: forecast.observationsUsed, evaluationSamples: evaluation?.sampleCount ?? 0, evaluationWindows: evaluation?.windowCount ?? 0, mae: evaluation?.mae ?? null,
        horizonDays: forecast.horizon, flags: forecast.dataQuality.flags,
        explanation: evaluation?.status === 'EVALUATED' ? 'Retrospective rolling-origin evaluation is available for the purchase target period; this does not guarantee future accuracy.' : 'Baseline demand is available, but fewer than three eligible target-period evaluation windows or unsafe evaluation totals limit reliability.' };
}
const display = value => value.toLocaleString('en-IN', { maximumFractionDigits: 6 });
function calculateRecommendation(product, policy, history, cutoff, reviewPeriodDays) {
    const currentStock = product.stock, reorderLevel = product.reorderLevel;
    const demandOutlook = [7, 14, 30].map(horizon => {
        const result = forecastProduct(history, cutoff, horizon, { evaluation: false });
        return { horizon, status: result.status, totalDemand: result.totalDemand, startDate: result.startDate, endDate: result.endDate, method: result.method };
    });
    const assumptions = { basis: 'ON_HAND_STOCK_ESTIMATE', usableOnHandAssumed: true, outstandingInbound: null, unfulfilledCommitments: null,
        operationalDataMissing: ['Confirmed outstanding inbound quantities', 'Unfulfilled commitments / reservations', 'Stock usability / damage classification', 'Unit of measure'],
        explanation: 'Uses recorded on-hand stock as usable stock. Inbound and commitments are unknown and omitted, not measured zero. Historical purchases and unpaid bills are never treated as inbound.' };
    const base = { productId: String(product._id), productName: product.name, currentStock, reorderLevel, demandOutlook, assumptions,
        calculationVersion: 'purchase-assistant-2', stockCoverage: { status: 'UNAVAILABLE', days: null, horizonDays: null }, reliability: reliability(null),
        supplier: policy ? { id: String(policy.supplier._id), name: policy.supplier.name } : null,
        leadTimeDays: policy?.leadTimeDays ?? null, safetyStock: policy?.safetyStock ?? null, reviewPeriodDays, estimatedPurchaseCost: null,
        costExplanation: 'Reliable supplier unit purchase cost is not configured. Selling price and historical bill rates are not used as procurement cost.' };
    if (!policy || !Number.isFinite(currentStock) || currentStock < 0 || currentStock > Number.MAX_SAFE_INTEGER)
        return { ...base, status: 'BLOCKED', priority: null, targetStock: null, suggestedOrderQuantity: null,
            explanation: !policy ? 'Configure an active supplier policy. Multiple suppliers require a unique preferred policy.' : 'Recorded on-hand stock is invalid; correct inventory through the existing workflow.' };
    const targetHorizon = policy.leadTimeDays + reviewPeriodDays;
    const forecast = forecastProduct(history, cutoff, targetHorizon);
    if (forecast.status !== 'READY') return { ...base, status: 'BLOCKED', forecast, reliability: reliability(forecast), priority: null, targetStock: null, suggestedOrderQuantity: null, explanation: forecast.explanation };
    const targetStock = forecast.totalDemand + policy.safetyStock, rawOrderQuantity = purchaseGap(targetStock, currentStock);
    const moqAdjustedQuantity = rawOrderQuantity > 0 ? Math.max(rawOrderQuantity, policy.moq) : 0;
    const suggestedOrderQuantity = rawOrderQuantity > 0 ? roundToPack(moqAdjustedQuantity, policy.packSize) : 0;
    if (suggestedOrderQuantity * 1000000 > Number.MAX_SAFE_INTEGER || ![targetStock, suggestedOrderQuantity].every(n => Number.isFinite(n) && n <= Number.MAX_SAFE_INTEGER))
        return { ...base, status: 'BLOCKED', priority: null, suggestedOrderQuantity: null, targetStock: null, explanation: 'Calculation exceeds safe numeric limits.' };
    const targetCoverage = coverage(currentStock, forecast.daily);
    const coverageForecast = targetHorizon >= 30 ? forecast : forecastProduct(history, cutoff, 30, { evaluation: false });
    const stockCoverage = coverageForecast.status === 'READY' ? coverage(currentStock, coverageForecast.daily) : base.stockCoverage;
    const daysToStockout = targetCoverage.firstShortageDay;
    const priority = !suggestedOrderQuantity ? 'No reorder required' : currentStock === 0 && forecast.totalDemand > 0 ? 'Critical' : daysToStockout !== null && daysToStockout <= policy.leadTimeDays ? 'Critical' : daysToStockout !== null && daysToStockout <= policy.leadTimeDays + Math.min(7, reviewPeriodDays) ? 'High' : daysToStockout !== null ? 'Medium' : 'Low';
    return { ...base, status: 'CALCULATED', forecast, reliability: reliability(forecast), stockCoverage, inventoryPositionEstimate: currentStock,
        targetStock, rawOrderQuantity, moq: policy.moq, packSize: policy.packSize, moqAdjustedQuantity, suggestedOrderQuantity, daysToStockout, priority,
        explanation: `Target = ${display(forecast.totalDemand)} forecast units over ${targetHorizon} days + ${display(policy.safetyStock)} safety stock. Gap = max(0, target − ${display(currentStock)} on-hand). Positive gaps apply MOQ ${display(policy.moq)}, then round up to packs of ${display(policy.packSize)}. ${suggestedOrderQuantity > 0 ? `Purchase ${display(suggestedOrderQuantity)} units to cover the target gap after ordering constraints.` : 'No purchase is needed: on-hand stock covers the demand target and safety stock.'} Approval does not create a purchase or alter stock.` };
}
module.exports = { calculateRecommendation, purchaseGap, roundToPack, coverage };
