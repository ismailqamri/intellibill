const { shiftDay } = require('./validation');
const VERSION = 'baseline-1';
const MINIMUM = { SMA: 14, WMA: 21, SAME_WEEKDAY: 28 };
const mean = values => values.reduce((average, value, index) => average + (value - average) / (index + 1), 0);
const weekday = date => new Date(`${date}T00:00:00Z`).getUTCDay();
function usable(day) {
    return day.observation === 'observed' && !day.isPartialCalendarDay && typeof day.quantitySold === 'number' && Number.isFinite(day.quantitySold) && day.quantitySold >= 0 && day.quantitySold <= Number.MAX_SAFE_INTEGER;
}
// Missing, invalid and partial dates break the training sequence. Never impute zero.
function recentSequence(daily) {
    const rows = [];
    for (let i = daily.length - 1; i >= 0; i--) {
        if (!usable(daily[i]) || (rows.length && shiftDay(daily[i].date, 1) !== rows[0].date)) break;
        rows.unshift(daily[i]);
    }
    return rows.slice(-56);
}
function chooseMethod(count) { return count >= 28 ? 'SAME_WEEKDAY' : count >= 21 ? 'WMA' : 'SMA'; }
function predict(training, startDate, horizon, method) {
    if (!MINIMUM[method] || training.length < MINIMUM[method]) return null;
    const window = training.slice(-(method === 'SMA' ? 14 : method === 'WMA' ? 21 : 56));
    const values = window.map(day => day.quantitySold);
    const baseline = method === 'WMA' ? values.reduce((sum, value, i) => sum + value * ((i + 1) / (values.length * (values.length + 1) / 2)), 0) : mean(values);
    return Array.from({ length: horizon }, (_, i) => {
        const date = shiftDay(startDate, i);
        const quantity = method === 'SAME_WEEKDAY' ? mean(window.filter(day => weekday(day.date) === weekday(date)).map(day => day.quantitySold)) : baseline;
        return { date, quantity: Math.max(0, quantity) };
    });
}
function backtest(daily, horizon, method) {
    const windows = [];
    // Latest 12 eligible origins, each using only records before its evaluation interval.
    for (let origin = daily.length - horizon; origin >= 14 && windows.length < 12; origin--) {
        const training = recentSequence(daily.slice(0, origin));
        const actual = daily.slice(origin, origin + horizon);
        if (actual.length !== horizon || !actual.every((day, i) => usable(day) && (!i || shiftDay(actual[i - 1].date, 1) === day.date)) || shiftDay(training.at(-1)?.date || '1000-01-01', 1) !== actual[0].date) continue;
        const selectedMethod = method || chooseMethod(training.length);
        const predicted = predict(training, actual[0].date, horizon, selectedMethod);
        if (!predicted) continue;
        windows.unshift({ origin: actual[0].date, method: selectedMethod, actualDemand: actual.reduce((s, d) => s + d.quantitySold, 0), predictedDemand: predicted.reduce((s, d) => s + d.quantity, 0), daily: actual.map((d, i) => ({ date: d.date, actual: d.quantitySold, predicted: predicted[i].quantity })) });
    }
    const points = windows.flatMap(window => window.daily);
    const actualDemand = points.reduce((s, d) => s + d.actual, 0), predictedDemand = points.reduce((s, d) => s + d.predicted, 0);
    const absoluteError = points.reduce((s, d) => s + Math.abs(d.actual - d.predicted), 0);
    const safe = [actualDemand, predictedDemand, absoluteError].every(value => Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER);
    return { status: !safe ? 'UNSAFE_TOTAL' : windows.length >= 3 ? 'EVALUATED' : 'INSUFFICIENT_EVALUATION', horizon, windowCount: windows.length, sampleCount: points.length,
        mae: safe && points.length ? absoluteError / points.length : null, actualDemand: safe ? actualDemand : null, predictedDemand: safe ? predictedDemand : null,
        wapePercent: safe && actualDemand > 0 ? absoluteError / actualDemand * 100 : null, windows,
        explanation: 'Rolling origins use only earlier complete observations. Up to 12 overlapping windows; repeated dates are counted once per origin, not independent samples. MAE is units/day. WAPE is unavailable when total actual demand is zero. No accuracy percentage or confidence interval is claimed. Mutable invoices prevent a true as-of historical audit.' };
}
function forecastProduct(history, to, horizon, { evaluation = true } = {}) {
    const training = recentSequence(history.daily);
    const method = chooseMethod(training.length), startDate = shiftDay(to, 1);
    const base = { productId: history.productId, productName: history.productName, startDate, endDate: shiftDay(startDate, horizon - 1), horizon, engineVersion: VERSION,
        observationsUsed: training.length < 14 ? training.length : Math.min(training.length, method === 'SMA' ? 14 : method === 'WMA' ? 21 : 56),
        dataQuality: { ...history.dataQuality, forecastReadiness: training.length >= 14 ? 'BASELINE_ESTIMATE' : 'INSUFFICIENT_DATA', status: training.length < 14 ? 'INSUFFICIENT_DATA' : history.dataQuality.flags.length ? 'WARNINGS' : 'OBSERVED_HISTORY', recentConsecutiveDays: training.length },
        limitations: ['Gross recorded sales, not lost demand or net returns.', 'No trading calendar, historical stockout data or unit-of-measure conversion.', 'No uncertainty interval; future patterns may differ.'] };
    if (training.length < 14 || training.at(-1)?.date !== to)
        return { ...base, status: 'INSUFFICIENT_DATA', method: null, daily: [], totalDemand: null, explanation: 'At least 14 consecutive completed, valid observed dates ending at the history cutoff are required. Missing, partial or invalid dates are unknown and break the sequence.', backtest: evaluation ? backtest(history.daily, horizon) : null };
    const daily = predict(training, startDate, horizon, method), totalDemand = daily.reduce((sum, day) => sum + day.quantity, 0);
    if (!Number.isFinite(totalDemand) || totalDemand > Number.MAX_SAFE_INTEGER)
        return { ...base, status: 'INSUFFICIENT_DATA', method: null, daily: [], totalDemand: null, explanation: 'Forecast total exceeds safe numeric limits.', backtest: null };
    const explanation = method === 'SMA' ? 'Mean of the latest 14 consecutive observed daily quantities.' : method === 'WMA' ? 'Latest 21 consecutive observed dates, weighted 1 through 21; the newest date has the greatest weight.' : 'Mean demand for the matching weekday over the latest 28–56 consecutive observed dates; at least four observations per weekday.';
    return { ...base, status: 'READY', method, daily, totalDemand, explanation, backtest: evaluation ? backtest(history.daily, horizon, method) : null };
}
function weeklyHistory(daily) {
    const weeks = new Map();
    for (const day of daily) {
        const start = shiftDay(day.date, -((weekday(day.date) + 6) % 7));
        if (!weeks.has(start)) weeks.set(start, { startDate: start, endDate: shiftDay(start, 6), observedDays: 0, knownQuantity: 0, calendarDays: 0 });
        const week = weeks.get(start); week.calendarDays++;
        if (usable(day)) { week.observedDays++; week.knownQuantity += day.quantitySold; }
    }
    return [...weeks.values()].map(week => ({ ...week, quantity: week.observedDays === 7 ? week.knownQuantity : null, status: week.observedDays === 7 ? 'COMPLETE' : 'INCOMPLETE' }));
}
module.exports = { VERSION, MINIMUM, recentSequence, predict, backtest, forecastProduct, weeklyHistory };
