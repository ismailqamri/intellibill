const { ProcurementError, objectId, parseHistoryQuery, todayIST, shiftDay } = require('./validation');
function keys(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new ProcurementError('INVALID_INPUT', 'Unsupported input fields. Owner identity cannot be supplied.');
}
function number(value, label, min, max, integer = false) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new ProcurementError('INVALID_NUMBER', `${label} must be ${integer ? 'an integer' : 'a number'} from ${min} to ${max}.`);
    return value;
}
function policyInput(body) {
    keys(body, ['product', 'supplier', 'leadTimeDays', 'moq', 'packSize', 'safetyStock', 'preferred', 'active']);
    if (typeof body.preferred !== 'boolean' || typeof body.active !== 'boolean') throw new ProcurementError('INVALID_POLICY', 'preferred and active must be booleans.');
    number(body.packSize, 'Pack size', .000001, 1000000000);
    if (Math.abs(body.packSize * 1000000 - Math.round(body.packSize * 1000000)) > 0.00001) throw new ProcurementError('INVALID_PACK_PRECISION', 'Pack size supports up to six decimal places.');
    return { product: objectId(body.product), supplier: objectId(body.supplier, 'Supplier ID'), leadTimeDays: number(body.leadTimeDays, 'Lead time', 0, 60, true), moq: number(body.moq, 'MOQ', 0, 1000000000), packSize: number(body.packSize, 'Pack size', .000001, 1000000000), safetyStock: number(body.safetyStock, 'Safety stock', 0, 1000000000), preferred: body.preferred, active: body.active };
}
function forecastInput(body, now) {
    keys(body, ['productIds', 'from', 'to', 'horizon', 'generationKey']);
    if (!Array.isArray(body.productIds) || body.productIds.some(id => typeof id !== 'string')) throw new ProcurementError('INVALID_PRODUCTS', 'productIds must be an array of ObjectIds.');
    if (![7, 14, 30].includes(body.horizon)) throw new ProcurementError('INVALID_HORIZON', 'horizon must be 7, 14 or 30 days.');
    if (typeof body.generationKey !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.generationKey)) throw new ProcurementError('INVALID_KEY', 'Provide a generationKey of 8–80 letters, digits or hyphens; reuse only for retrying the same request.');
    const range = parseHistoryQuery({ productIds: body.productIds.join(','), ...(body.from === undefined ? {} : { from: body.from }), ...(body.to === undefined ? {} : { to: body.to }) }, undefined, now);
    if (range.to >= todayIST(now)) throw new ProcurementError('INCOMPLETE_HISTORY', 'Forecasts require completed dates ending no later than yesterday.');
    return { range, horizon: body.horizon, generationKey: body.generationKey };
}
function pagination(query, extras = []) {
    keys(query, ['page', 'limit', ...extras]);
    const read = (value, fallback, max) => value === undefined ? fallback : typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value) ? number(Number(value), 'Pagination', 1, max, true) : number(null, 'Pagination', 1, max);
    const page = read(query.page, 1, 10000), limit = read(query.limit, 20, 50);
    return { page, limit, skip: (page - 1) * limit };
}
function statusInput(body) {
    keys(body, ['status', 'revision']);
    if (!['Reviewed', 'Approved', 'Rejected'].includes(body.status)) throw new ProcurementError('INVALID_STATUS', 'Choose Reviewed, Approved or Rejected.');
    number(body.revision, 'Revision', 0, 100, true);
    return body;
}
function freshCutoff(cutoff, now) { return cutoff === shiftDay(todayIST(now), -1); }
module.exports = { keys, number, policyInput, forecastInput, pagination, statusInput, freshCutoff };
