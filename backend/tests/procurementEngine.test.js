const { test } = require('node:test');
const assert = require('node:assert/strict');
const { forecastProduct, backtest, predict, weeklyHistory } = require('../procurement/forecastEngine');
const { calculateRecommendation } = require('../procurement/calculation');
const { policyInput, forecastInput, pagination, statusInput } = require('../procurement/input');
const { shiftDay } = require('../procurement/validation');
const id = 'a'.repeat(24), supplierId = 'b'.repeat(24);
const history = (count, value = () => 2) => ({ productId: id, productName: 'Test', daily: Array.from({ length: count }, (_, i) => ({ date: shiftDay('2026-08-01', i), observation: 'observed', quantitySold: value(i), isPartialCalendarDay: false })), dataQuality: { flags: [] } });
const forecast = (data, horizon = 7) => forecastProduct(data, data.daily.at(-1).date, horizon);
const policy = { supplier: { _id: supplierId, name: 'Supplier' }, leadTimeDays: 3, safetyStock: 5, moq: 10, packSize: 6 };
const product = { _id: id, name: 'Test', stock: 1, reorderLevel: 10 };
const calc = (stock, changes = {}, value = () => 2) => { const h = history(60, value); return calculateRecommendation({ ...product, stock }, { ...policy, ...changes }, h, h.daily.at(-1).date, 7); };
for (const horizon of [7, 14, 30]) test(`SMA latest 14 days; horizon ${horizon}`, () => { const r = forecast(history(14, i => i + 1), horizon); assert.equal(r.method, 'SMA'); assert.equal(r.totalDemand, 7.5 * horizon); assert.equal(r.daily.length, horizon); });
test('weighted average: increasing weights 1 through 21', () => { const r = forecast(history(21, i => i + 1)); assert.equal(r.method, 'WMA'); const expected = Array.from({ length: 21 }, (_, i) => (i + 1) ** 2).reduce((a, b) => a + b) / 231; assert.ok(Math.abs(r.daily[0].quantity - expected) < 1e-12); });
test('same weekday uses matching days and at least four weeks', () => { const r = forecast(history(56, i => i % 7 + 1), 14); assert.equal(r.method, 'SAME_WEEKDAY'); assert.equal(r.observationsUsed, 56); assert.deepEqual(r.daily.map(d => d.quantity), Array.from({ length: 14 }, (_, i) => i % 7 + 1)); });
test('explicit observed zero is valid; missing is unknown', () => { assert.equal(forecast(history(28, () => 0)).totalDemand, 0); const h = history(28); h.daily[27].observation = 'missing'; h.daily[27].quantitySold = null; assert.equal(forecast(h).totalDemand, null); });
test('negative, nonfinite, partial and short history cannot train', () => { for (const q of [-1, Infinity, NaN, null, '2']) { const h = history(28); h.daily[26].quantitySold = q; assert.equal(forecast(h).status, 'INSUFFICIENT_DATA'); } for (const observation of ['partial', 'invalid', 'missing']) { const h = history(28); h.daily[27].observation = observation; assert.equal(forecast(h).status, 'INSUFFICIENT_DATA'); } assert.equal(forecast(history(13)).status, 'INSUFFICIENT_DATA'); });
test('older gaps excluded; latest consecutive block can train with warnings', () => { const h = history(40); h.daily[10].observation = 'missing'; h.dataQuality.flags.push('MISSING_DATES_NOT_ZERO_FILLED'); const r = forecast(h); assert.equal(r.method, 'SAME_WEEKDAY'); assert.equal(r.observationsUsed, 29); assert.equal(r.dataQuality.status, 'WARNINGS'); });
test('irregular spikes affect prediction; no invented accuracy', () => { const r = forecast(history(21, i => i === 20 ? 100 : 1)); assert.ok(r.daily.every(d => d.quantity > 1 && Number.isFinite(d.quantity))); assert.equal(r.accuracy, undefined); });
test('unsafe prediction totals blocked', () => { assert.equal(forecast(history(28, () => Number.MAX_SAFE_INTEGER)).status, 'INSUFFICIENT_DATA'); });
test('rolling origin MAE and totals with bounded overlapping windows', () => { const r = backtest(history(60, i => i + 1).daily, 7, 'SMA'); assert.equal(r.windowCount, 12); assert.equal(r.sampleCount, 84); const points = r.windows.flatMap(w => w.daily); assert.equal(r.mae, points.reduce((s, d) => s + Math.abs(d.actual - d.predicted), 0) / points.length); assert.equal(r.actualDemand, points.reduce((s, d) => s + d.actual, 0)); });
test('backtest no future leakage and unknown actuals never evaluated', () => { const h = history(60), before = backtest(h.daily, 7, 'SMA'); h.daily[59].quantitySold = 1000; const after = backtest(h.daily, 7, 'SMA'); assert.deepEqual(before.windows.at(-1).daily.map(d => d.predicted), after.windows.at(-1).daily.map(d => d.predicted)); h.daily[59].observation = 'missing'; assert.ok(backtest(h.daily, 7, 'SMA').windows.every(w => w.daily.every(d => d.date !== h.daily[59].date))); });
test('zero denominator, no evaluation samples and short method training', () => { const z = backtest(history(60, () => 0).daily, 7, 'SMA'); assert.equal(z.mae, 0); assert.equal(z.wapePercent, null); const s = backtest(history(14).daily, 7, 'SMA'); assert.equal(s.mae, null); assert.equal(s.status, 'INSUFFICIENT_EVALUATION'); assert.equal(predict(history(13).daily, '2026-11-01', 7, 'SMA'), null); });
test('weekly totals require seven usable observations', () => { const h = history(21); h.daily[8].observation = 'missing'; const weeks = weeklyHistory(h.daily); assert.ok(weeks.some(w => w.status === 'COMPLETE')); assert.ok(weeks.some(w => w.quantity === null)); });
test('sufficient stock: no MOQ applied to zero gap', () => { const r = calc(100); assert.equal(r.suggestedOrderQuantity, 0); assert.equal(r.priority, 'No reorder required'); assert.equal(r.moqAdjustedQuantity, 0); });
test('lead time plus review plus safety stock, low stock critical', () => { const r = calc(1); assert.equal(r.targetStock, 25); assert.equal(r.rawOrderQuantity, 24); assert.equal(r.suggestedOrderQuantity, 24); assert.equal(r.priority, 'Critical'); });
test('zero stock: critical for positive demand; safety-only gap Low', () => { assert.equal(calc(0).priority, 'Critical'); assert.equal(calc(0, {}, () => 0).priority, 'Low'); });
test('positive gap applies MOQ followed by pack rounding', () => { const r = calc(24); assert.equal(r.rawOrderQuantity, 1); assert.equal(r.moqAdjustedQuantity, 10); assert.equal(r.suggestedOrderQuantity, 12); assert.equal(r.priority, 'Low'); });
test('High and Medium follow cumulative stock coverage', () => { assert.equal(calc(8).priority, 'High'); const h = history(60); const r = calculateRecommendation({ ...product, stock: 30 }, policy, h, h.daily.at(-1).date, 20); assert.equal(r.priority, 'Medium'); });
test('unknown inbound and commitments remain null, purchase costs not invented', () => { const r = calc(0); assert.equal(r.assumptions.outstandingInbound, null); assert.equal(r.assumptions.unfulfilledCommitments, null); assert.equal(r.inventoryPositionEstimate, 0); assert.equal(r.estimatedPurchaseCost, null); });
test('invalid stock, absent policy, insufficient data block recommendations', () => { const h = history(10); assert.equal(calculateRecommendation(product, policy, h, h.daily.at(-1).date, 7).status, 'BLOCKED'); assert.equal(calculateRecommendation(product, null, h, h.daily.at(-1).date, 7).status, 'BLOCKED'); for (const n of [-1, NaN, Infinity]) assert.equal(calc(n).status, 'BLOCKED'); });
const validPolicy = { product: id, supplier: supplierId, leadTimeDays: 7, moq: 1, packSize: 1, safetyStock: 2, preferred: true, active: true };
for (const [key, value] of [['leadTimeDays', -1], ['leadTimeDays', 61], ['leadTimeDays', 1.5], ['moq', -1], ['packSize', 0], ['safetyStock', NaN], ['moq', '1'], ['preferred', 'true'], ['supplier', 'bad'], ['product', { $ne: null }], ['user', id], ['creditDays', 5]]) test(`policy rejects ${key}=${String(value)}`, () => assert.throws(() => policyInput({ ...validPolicy, [key]: value })));
test('valid supplier policy', () => assert.equal(policyInput(validPolicy).leadTimeDays, 7));
test('forecast rejects invalid IDs, future/today dates, horizons, owners and oversized batches', () => { const body = { productIds: [id], horizon: 7, generationKey: 'fixture-key' }, now = new Date('2026-11-30T08:00:00Z'); assert.equal(forecastInput(body, now).range.to, '2026-11-29'); for (const values of [{ user: id }, { horizon: 8 }, { to: '2026-11-30' }, { from: '2026-02-30' }, { productIds: Array(21).fill(id) }, { productIds: ['bad'] }, { generationKey: '' }]) assert.throws(() => forecastInput({ ...body, ...values }, now)); });
test('pagination and lifecycle inputs bounded', () => { assert.equal(pagination({}).limit, 20); assert.throws(() => pagination({ limit: '51' })); assert.throws(() => pagination({ owner: id })); assert.equal(statusInput({ status: 'Approved', revision: 1 }).status, 'Approved'); assert.throws(() => statusInput({ status: 'Draft', revision: 0 })); assert.throws(() => statusInput({ status: 'Reviewed', revision: -1 })); });

test('fractional packs normalized without floating pack multiples', () => { const r = calc(.7, { safetyStock: 0, moq: 0, packSize: .1 }, () => .1); assert.equal(r.suggestedOrderQuantity, .3); assert.throws(() => policyInput({ ...validPolicy, packSize: .1234567 })); });

test('pack scaling exceeding safe integer precision is blocked', () => assert.equal(calc(0, {}, () => 1e14).status, 'BLOCKED'));

test('exact sufficient fractional stock does not trigger phantom MOQ', () => {
    const h = history(28, () => .1);
    const r = calculateRecommendation({ ...product, stock: .3 }, { ...policy, leadTimeDays: 0, safetyStock: .2, moq: 10, packSize: 1 }, h, h.daily.at(-1).date, 1);
    assert.equal(r.rawOrderQuantity, 0); assert.equal(r.suggestedOrderQuantity, 0); assert.equal(r.priority, 'No reorder required');
});
test('fractional arithmetic at exact pack boundary never adds a phantom pack', () => {
    const h = history(28, () => .1);
    const r = calculateRecommendation({ ...product, stock: 0 }, { ...policy, leadTimeDays: 0, safetyStock: 0, moq: 0, packSize: .1 }, h, h.daily.at(-1).date, 3);
    assert.equal(r.suggestedOrderQuantity, .3);
});
test('real fractional gaps still apply MOQ and real pack overflow rounds up', () => {
    const { purchaseGap, roundToPack } = require('../procurement/calculation');
    assert.ok(purchaseGap(.3000001, .3) > 0); assert.equal(roundToPack(.3000001, .1), .4);
    assert.ok(purchaseGap(.0000001, 0) > 0); assert.equal(roundToPack(.0000001, 1), 1);
});
test('every new recommendation exposes all three demand horizons using actual input history', () => {
    const r = calc(1);
    assert.deepEqual(r.demandOutlook.map(item => [item.horizon, item.totalDemand]), [[7, 14], [14, 28], [30, 60]]);
    assert.equal(r.calculationVersion, 'purchase-assistant-2'); assert.equal(r.forecast.horizon, 10);
});
test('coverage handles fractional days, zero stock, zero demand and finite lower bounds', () => {
    assert.equal(calc(3).stockCoverage.days, 1.5); assert.equal(calc(3).stockCoverage.firstShortageDay, 2);
    assert.equal(calc(0).stockCoverage.days, 0);
    assert.equal(calc(100).stockCoverage.status, 'AT_LEAST'); assert.equal(calc(100).stockCoverage.days, 30);
    assert.equal(calc(0, {}, () => 0).stockCoverage.status, 'AT_LEAST');
});
test('coverage uses weekday sequence, not global average demand', () => {
    const { coverage } = require('../procurement/calculation');
    assert.equal(coverage(6, [{ quantity: 0 }, { quantity: 4 }, { quantity: 4 }]).days, 2.5);
    assert.equal(coverage(.3, [{ quantity: .1 }, { quantity: .2 }]).status, 'AT_LEAST');
});
test('reliability evaluates purchase target horizon; short evaluation is not claimed reliable', () => {
    const ready = calc(3); assert.equal(ready.reliability.status, 'EVALUATED'); assert.equal(ready.reliability.horizonDays, 10); assert.ok(ready.reliability.evaluationSamples > 0);
    const h = history(14), limited = calculateRecommendation(product, policy, h, h.daily.at(-1).date, 7);
    assert.equal(limited.reliability.status, 'LIMITED_EVALUATION'); assert.equal(limited.reliability.mae, null);
});
test('insufficient history and missing supplier remain blocked with unknown quantities', () => {
    const h = history(10), blocked = calculateRecommendation(product, policy, h, h.daily.at(-1).date, 7);
    assert.ok(blocked.demandOutlook.every(item => item.totalDemand === null)); assert.equal(blocked.stockCoverage.days, null); assert.equal(blocked.suggestedOrderQuantity, null);
    const good = history(60), noSupplier = calculateRecommendation(product, null, good, good.daily.at(-1).date, 7);
    assert.equal(noSupplier.demandOutlook[0].totalDemand, 14); assert.equal(noSupplier.suggestedOrderQuantity, null);
});
