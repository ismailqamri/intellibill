const { TIMEZONE } = require("./validation");
const MAX_SOURCE_INVOICES = 20000;
const MAX_SOURCE_LINES = 100000;
const MAX_TIME_MS = 5000;
function buildHistoryPipeline(ownerId, productIds, range) {
    const cancelled = { $or: [{ $eq: ["$status", "CANCELLED"] }, { $ne: [{ $ifNull: ["$cancelledAt", null] }, null] }] };
    const quantityNumber = { $convert: { input: "$items.quantity", to: "double", onError: null, onNull: null } };
    const validQuantity = { $and: [{ $isNumber: "$items.quantity" }, { $gt: ["$quantityNumber", 0] }, { $lte: ["$quantityNumber", Number.MAX_SAFE_INTEGER] }] };
    const included = { $eq: ["$isCancelled", false] };
    return [
        { $match: { user: ownerId, $expr: { $eq: [{ $type: "$invoiceDate" }, "date"] }, invoiceDate: { $gte: range.start, $lt: range.endExclusive }, "items.product": { $in: productIds } } },
        { $limit: MAX_SOURCE_INVOICES + 1 },
        { $project: { invoiceDate: 1, status: 1, cancelledAt: 1, items: { $slice: [{ $filter: { input: { $cond: [{ $isArray: "$items" }, "$items", []] }, as: "line", cond: { $in: ["$$line.product", productIds] } } }, MAX_SOURCE_LINES + 1] } } },
        { $facet: {
                invoiceScope: [{ $count: "count" }],
                lineScope: [{ $unwind: "$items" }, { $limit: MAX_SOURCE_LINES + 1 }, { $count: "count" }],
                history: [
                    { $unwind: "$items" }, { $limit: MAX_SOURCE_LINES + 1 },
                    { $set: { isCancelled: cancelled, quantityNumber, legacyStatusMissing: { $in: [{ $type: "$status" }, ["missing", "null"]] } } },
                    { $set: { validQuantity } },
                    { $group: { _id: { invoice: "$_id", product: "$items.product", date: { $dateToString: { date: "$invoiceDate", format: "%Y-%m-%d", timezone: TIMEZONE } } },
                            isCancelled: { $first: "$isCancelled" }, legacyStatusMissing: { $first: "$legacyStatusMissing" }, itemCount: { $sum: 1 },
                            validItemCount: { $sum: { $cond: [{ $and: [included, "$validQuantity"] }, 1, 0] } },
                            invalidItemCount: { $sum: { $cond: [{ $and: [included, { $not: ["$validQuantity"] }] }, 1, 0] } },
                            quantitySold: { $sum: { $cond: [{ $and: [included, "$validQuantity"] }, "$quantityNumber", 0] } }
                        } },
                    { $group: { _id: { product: "$_id.product", date: "$_id.date" },
                            candidateInvoiceCount: { $sum: 1 },
                            sourceInvoiceCount: { $sum: { $cond: [{ $eq: ["$isCancelled", false] }, 1, 0] } },
                            excludedCancelledInvoiceCount: { $sum: { $cond: ["$isCancelled", 1, 0] } },
                            legacyStatusInvoiceCount: { $sum: { $cond: [{ $and: [{ $eq: ["$isCancelled", false] }, "$legacyStatusMissing"] }, 1, 0] } },
                            duplicateProductLineInvoiceCount: { $sum: { $cond: [{ $and: [{ $eq: ["$isCancelled", false] }, { $gt: ["$itemCount", 1] }] }, 1, 0] } },
                            validItemCount: { $sum: "$validItemCount" }, invalidItemCount: { $sum: "$invalidItemCount" }, quantitySold: { $sum: "$quantitySold" }
                        } },
                    { $sort: { "_id.product": 1, "_id.date": 1 } },
                    { $group: { _id: "$_id.product", daily: { $push: { date: "$_id.date", quantitySold: "$quantitySold", candidateInvoiceCount: "$candidateInvoiceCount", sourceInvoiceCount: "$sourceInvoiceCount", excludedCancelledInvoiceCount: "$excludedCancelledInvoiceCount", legacyStatusInvoiceCount: "$legacyStatusInvoiceCount", duplicateProductLineInvoiceCount: "$duplicateProductLineInvoiceCount", validItemCount: "$validItemCount", invalidItemCount: "$invalidItemCount" } } } }
                ]
            } }
    ];
}
module.exports = { buildHistoryPipeline, MAX_SOURCE_INVOICES, MAX_SOURCE_LINES, MAX_TIME_MS };
