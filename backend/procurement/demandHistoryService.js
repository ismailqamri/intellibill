const mongoose = require("mongoose");
const Product = require("../models/Product");
const Invoice = require("../models/Invoice");
const { ProcurementError, shiftDay } = require("./validation");
const { buildHistoryPipeline, MAX_SOURCE_INVOICES, MAX_SOURCE_LINES, MAX_TIME_MS } = require("./aggregation");
const COUNT_FIELDS = ["candidateInvoiceCount", "sourceInvoiceCount", "excludedCancelledInvoiceCount", "legacyStatusInvoiceCount", "duplicateProductLineInvoiceCount", "validItemCount", "invalidItemCount"];
function formatProductHistory(product, aggregation, range) {
    const recorded = new Map((aggregation?.daily || []).map(row => [row.date, row]));
    const daily = [], totals = Object.fromEntries(COUNT_FIELDS.map(key => [key, 0]));
    let knownQuantitySold = 0, unsafeSum = false, usableObservedDays = 0;
    const missingDates = [], partialDates = [], invalidDates = [];
    for (let index = 0; index < range.days; index++) {
        const date = shiftDay(range.from, index), row = recorded.get(date);
        const counts = Object.fromEntries(COUNT_FIELDS.map(key => [key, Number(row?.[key] || 0)]));
        for (const key of COUNT_FIELDS)
            totals[key] += counts[key];
        const partialDay = date === range.today;
        const sum = Number(row?.quantitySold ?? 0), safeSum = Number.isFinite(sum) && sum >= 0 && sum <= Number.MAX_SAFE_INTEGER;
        const quantitySold = counts.validItemCount > 0 && safeSum ? sum : null;
        const observation = counts.validItemCount > 0 ? (!safeSum ? "invalid" : counts.invalidItemCount > 0 || partialDay ? "partial" : "observed") : counts.invalidItemCount > 0 ? "invalid" : "missing";
        if (observation === "missing")
            missingDates.push(date);
        if (observation === "partial")
            partialDates.push(date);
        if (observation === "invalid")
            invalidDates.push(date);
        if (observation === "observed")
            usableObservedDays++;
        if (counts.validItemCount > 0 && !safeSum)
            unsafeSum = true;
        if (quantitySold !== null)
            knownQuantitySold += quantitySold;
        daily.push({ date, quantitySold, observation, isPartialCalendarDay: partialDay, ...counts });
    }
    if (!Number.isFinite(knownQuantitySold) || knownQuantitySold > Number.MAX_SAFE_INTEGER)
        unsafeSum = true;
    const completedRequestedDays = range.days - (range.to === range.today ? 1 : 0);
    const insufficient = usableObservedDays < range.minObservedDays || completedRequestedDays < range.minObservedDays;
    const flags = [];
    if (insufficient)
        flags.push("INSUFFICIENT_OBSERVED_HISTORY");
    if (missingDates.length)
        flags.push("MISSING_DATES_NOT_ZERO_FILLED");
    if (totals.invalidItemCount)
        flags.push("INVALID_QUANTITIES_EXCLUDED");
    if (totals.duplicateProductLineInvoiceCount)
        flags.push("DUPLICATE_PRODUCT_LINES_SUMMED");
    if (totals.legacyStatusInvoiceCount)
        flags.push("LEGACY_INVOICE_STATUS_MISSING");
    if (range.to === range.today)
        flags.push("CURRENT_DAY_PARTIAL");
    if (unsafeSum)
        flags.push("QUANTITY_SUM_UNSAFE");
    return { productId: String(product._id), productName: product.name, daily,
        summary: { knownQuantitySold: unsafeSum ? null : knownQuantitySold, quantityComplete: missingDates.length === 0 && partialDates.length === 0 && invalidDates.length === 0 && !unsafeSum,
            requestedDays: range.days, completedRequestedDays, usableObservedDays, missingDates, partialDates, invalidDates, ...totals },
        dataQuality: { historyAssessment: insufficient ? "INSUFFICIENT_HISTORY" : "OBSERVED_HISTORY_THRESHOLD_MET", minObservedDays: range.minObservedDays, flags,
            unitOfMeasure: "NOT_RECORDED", tradingCalendar: "NOT_RECORDED", historicalStockAvailability: "NOT_RECORDED", forecastReadiness: "NOT_EVALUATED",
            notes: ["Null quantity means unknown or invalid, not zero demand.", "Partial quantities include valid source lines only and may understate recorded sales.", "No transaction on a date does not establish that the business was open or the product was available.", "Invoice history is mutable; payment and invoice edits can affect source records."] } };
}
function createDemandHistoryService({ ProductModel = Product, InvoiceModel = Invoice } = {}) {
    async function getHistory(ownerId, range) {
        const owner = new mongoose.Types.ObjectId(String(ownerId));
        const ids = range.productIds.map(id => new mongoose.Types.ObjectId(id));
        const products = await ProductModel.find({ _id: { $in: ids }, user: owner }).select("_id name").limit(ids.length).maxTimeMS(MAX_TIME_MS).lean();
        if (products.length !== ids.length)
            throw new ProcurementError("PRODUCT_NOT_FOUND", "One or more products were not found in your account. Ownerless products are excluded.", 404);
        let raw;
        try {
            raw = await InvoiceModel.aggregate(buildHistoryPipeline(owner, ids, range)).option({ maxTimeMS: MAX_TIME_MS, allowDiskUse: false });
        }
        catch (error) {
            if ([50, 292, 16819, 4031700].includes(error.code))
                throw new ProcurementError("QUERY_RESOURCE_LIMIT", "History exceeded its query budget. Use a shorter date range or fewer products.", 422);
            throw error;
        }
        const result = raw[0] || {}, invoiceCount = result.invoiceScope?.[0]?.count || 0, lineCount = result.lineScope?.[0]?.count || 0;
        if (invoiceCount > MAX_SOURCE_INVOICES || lineCount > MAX_SOURCE_LINES)
            throw new ProcurementError("SOURCE_LIMIT_EXCEEDED", "History exceeds the source-volume limit. Narrow the date range or product list; no truncated history was returned.", 422);
        const byProduct = new Map((result.history || []).map(row => [String(row._id), row]));
        const byId = new Map(products.map(product => [String(product._id), product]));
        return { range: { from: range.from, to: range.to, timezone: range.timezone, asOf: range.asOf.toISOString(), endExclusive: range.endExclusive.toISOString() },
            source: { matchedInvoiceCount: invoiceCount, matchedItemCount: lineCount, includesPaymentStatuses: ["PAID", "PARTIAL", "PENDING"],
                cancelledInvoicesExcluded: true, ownership: "Exact Product.user and Invoice.user match to verified authenticated user; ownerless records excluded.",
                scope: "Counts cover only requested products in owner-scoped, typed invoiceDate range. Missing/mistyped invoice dates cannot be assigned to the range and are not globally audited.",
                unassignableInvoiceDateAudit: { performed: false, count: null, reason: "Missing/mistyped invoiceDate records cannot be placed in the requested range; createdAt is never substituted." },
                limits: { maxDays: 366, maxProducts: 20, maxSourceInvoices: MAX_SOURCE_INVOICES, maxSourceItems: MAX_SOURCE_LINES, maxTimeMS: MAX_TIME_MS } },
            products: range.productIds.map(id => formatProductHistory(byId.get(id), byProduct.get(id), range)) };
    }
    return { getHistory };
}
module.exports = { createDemandHistoryService, formatProductHistory, ...createDemandHistoryService() };
