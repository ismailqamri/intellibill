const DAY_MS = 86400000;
const TIMEZONE = "Asia/Kolkata";
const MAX_DAYS = 366;
const MAX_PRODUCTS = 20;
const DEFAULT_MIN_OBSERVED_DAYS = 14;
class ProcurementError extends Error {
    constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
function objectId(value, label = "Product ID") {
    if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value))
        throw new ProcurementError("INVALID_ID", `${label} must be a 24-character ObjectId.`);
    return value.toLowerCase();
}
function dateString(value, label) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        throw new ProcurementError("INVALID_DATE", `${label} must use YYYY-MM-DD.`);
    const date = new Date(`${value}T00:00:00Z`);
    if (Number(value.slice(0, 4)) < 1000 || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
        throw new ProcurementError("INVALID_DATE", `${label} must be a valid calendar date.`);
    return value;
}
function shiftDay(date, delta) { return new Date(new Date(`${date}T00:00:00Z`).getTime() + delta * DAY_MS).toISOString().slice(0, 10); }
function todayIST(now = new Date()) { return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10); }
function parseHistoryQuery(query = {}, singleProductId, now = new Date()) {
    const allowed = singleProductId ? ["from", "to", "minObservedDays"] : ["productIds", "from", "to", "minObservedDays"];
    if (!query || typeof query !== "object" || Array.isArray(query) || Object.keys(query).some(key => !allowed.includes(key)))
        throw new ProcurementError("INVALID_QUERY", "Only product IDs, from, to and minObservedDays are supported; ownership cannot be supplied by the caller.");
    let ids;
    if (singleProductId !== undefined)
        ids = [objectId(singleProductId)];
    else {
        if (typeof query.productIds !== "string" || query.productIds.length > MAX_PRODUCTS * 25)
            throw new ProcurementError("INVALID_PRODUCTS", `Provide a comma-separated productIds list of 1–${MAX_PRODUCTS} ObjectIds.`);
        ids = query.productIds.split(",").map(value => objectId(value.trim()));
        if (ids.length < 1 || ids.length > MAX_PRODUCTS || new Set(ids).size !== ids.length)
            throw new ProcurementError("INVALID_PRODUCTS", `Provide 1–${MAX_PRODUCTS} distinct product IDs.`);
    }
    const today = todayIST(now);
    const to = query.to === undefined ? shiftDay(today, -1) : dateString(query.to, "to");
    const from = query.from === undefined ? shiftDay(to, -29) : dateString(query.from, "from");
    dateString(from, "from");
    if (from > to)
        throw new ProcurementError("INVALID_RANGE", "from must be on or before to.");
    if (to > today)
        throw new ProcurementError("FUTURE_RANGE", "Demand history cannot include future calendar dates.");
    const days = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / DAY_MS + 1;
    if (days > MAX_DAYS)
        throw new ProcurementError("RANGE_TOO_LARGE", `History is limited to ${MAX_DAYS} inclusive days per request.`);
    let minObservedDays = DEFAULT_MIN_OBSERVED_DAYS;
    if (query.minObservedDays !== undefined) {
        if (typeof query.minObservedDays !== "string" || !/^[1-9]\d{0,2}$/.test(query.minObservedDays) || Number(query.minObservedDays) > MAX_DAYS)
            throw new ProcurementError("INVALID_THRESHOLD", `minObservedDays must be an integer between 1 and ${MAX_DAYS}.`);
        minObservedDays = Number(query.minObservedDays);
    }
    const start = new Date(`${from}T00:00:00+05:30`);
    const endExclusive = new Date(`${shiftDay(to, 1)}T00:00:00+05:30`);
    return { productIds: ids, from, to, days, timezone: TIMEZONE, today, minObservedDays, start, endExclusive: new Date(Math.min(endExclusive.getTime(), now.getTime())), asOf: new Date(now) };
}
module.exports = { ProcurementError, objectId, dateString, shiftDay, todayIST, parseHistoryQuery, MAX_DAYS, MAX_PRODUCTS, TIMEZONE };
