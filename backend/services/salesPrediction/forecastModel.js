const { shiftDateKey, weekdayOfKey, round2 } = require("./dateUtils");

const mean = (arr) => (arr.length ? arr.reduce((sum, v) => sum + v, 0) / arr.length : 0);

/**
 * Solve linear system A * x = b using Gauss-Jordan elimination with partial pivoting.
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) {
        maxRow = r;
      }
    }
    if (Math.abs(M[maxRow][col]) < 1e-12) {
      return null;
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) {
      M[col][c] /= pivot;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  return M.map((row) => row[n]);
}

function buildFeatureVector(idx, totalLen, dow, lag1, lag7, roll7, scale) {
  const tNorm = totalLen > 1 ? idx / (totalLen - 1) : 0;
  const angle1 = (2 * Math.PI * dow) / 7;
  const angle2 = (4 * Math.PI * dow) / 7;
  const norm = scale > 0 ? scale : 1;
  return [
    1,
    tNorm,
    Math.sin(angle1),
    Math.cos(angle1),
    Math.sin(angle2),
    Math.cos(angle2),
    lag1 / norm,
    lag7 / norm,
    roll7 / norm,
  ];
}

/**
 * Fit Ridge-regularized multivariate linear regression on daily revenue values.
 */
function fitRidgeRegression(series, lambda = 2.5) {
  const values = series.map((d) => d.netRevenue);
  const n = values.length;
  if (n < 14) {
    return null;
  }
  const startIdx = Math.min(7, Math.max(1, Math.floor(n * 0.15)));
  const scale = Math.max(1, mean(values));

  const X = [];
  const y = [];
  for (let i = startIdx; i < n; i++) {
    const lag1 = values[i - 1] ?? scale;
    const lag7 = values[i - 7] ?? lag1;
    const rollSlice = values.slice(Math.max(0, i - 7), i);
    const roll7 = rollSlice.length ? mean(rollSlice) : scale;
    X.push(buildFeatureVector(i, n, series[i].dayOfWeek, lag1, lag7, roll7, scale));
    y.push(values[i]);
  }

  if (X.length < 7) {
    return null;
  }

  const p = X[0].length;
  const XtX = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty = Array(p).fill(0);

  for (let r = 0; r < X.length; r++) {
    const row = X[r];
    for (let i = 0; i < p; i++) {
      Xty[i] += row[i] * y[r];
      for (let j = 0; j < p; j++) {
        XtX[i][j] += row[i] * row[j];
      }
    }
  }
  // Do not penalize intercept (index 0)
  for (let i = 1; i < p; i++) {
    XtX[i][i] += lambda;
  }

  const weights = solveLinearSystem(XtX, Xty);
  if (!weights || weights.some((w) => !Number.isFinite(w))) {
    return null;
  }

  const predictRow = (features) => {
    const raw = features.reduce((sum, f, i) => sum + f * weights[i], 0);
    // Clamp extreme extrapolations to reasonable bounds based on historical max
    const cap = Math.max(scale * 4, Math.max(...values, 1) * 1.6);
    return Math.max(0, Math.min(cap, raw));
  };

  const fitted = [];
  for (let i = 0; i < n; i++) {
    if (i < startIdx) {
      fitted.push(Math.max(0, values[i]));
    } else {
      const lag1 = values[i - 1] ?? scale;
      const lag7 = values[i - 7] ?? lag1;
      const roll7 = mean(values.slice(Math.max(0, i - 7), i));
      fitted.push(predictRow(buildFeatureVector(i, n, series[i].dayOfWeek, lag1, lag7, roll7, scale)));
    }
  }

  const forecast = (horizonDays, lastDateKey) => {
    const historyBuf = [...values];
    const out = [];
    for (let h = 1; h <= horizonDays; h++) {
      const date = shiftDateKey(lastDateKey, h);
      const dow = weekdayOfKey(date);
      const idx = n - 1 + h;
      const lag1 = historyBuf[historyBuf.length - 1] ?? scale;
      const lag7 = historyBuf[historyBuf.length - 7] ?? lag1;
      const roll7 = mean(historyBuf.slice(-7));
      const pred = predictRow(buildFeatureVector(idx, n, dow, lag1, lag7, roll7, scale));
      historyBuf.push(pred);
      out.push(pred);
    }
    return out;
  };

  return { id: "RIDGE_REGRESSION", label: "Smart Trend & Day-of-Week Forecast", fitted, forecast };
}

/**
 * Fit Damped Holt's Exponential Smoothing with Weekday Seasonality Factors.
 */
function fitHoltWintersWeekday(series) {
  const values = series.map((d) => d.netRevenue);
  const n = values.length;
  if (n < 7) return null;

  const avg = Math.max(1, mean(values));
  const weekdayTotals = Array(7).fill(0);
  const weekdayCounts = Array(7).fill(0);
  for (const d of series) {
    weekdayTotals[d.dayOfWeek] += d.netRevenue;
    weekdayCounts[d.dayOfWeek] += 1;
  }
  const seasonal = weekdayTotals.map((sum, dow) => {
    if (!weekdayCounts[dow]) return 1;
    const ratio = sum / weekdayCounts[dow] / avg;
    return Math.max(0.45, Math.min(1.85, ratio));
  });

  const alpha = 0.28;
  const beta = 0.12;
  const phi = 0.85;
  let level = mean(values.slice(0, Math.min(7, n)));
  let trend = 0;

  const fitted = [];
  for (let i = 0; i < n; i++) {
    const s = seasonal[series[i].dayOfWeek] || 1;
    const oneStep = Math.max(0, (level + phi * trend) * s);
    fitted.push(oneStep);
    const deseasonalized = values[i] / s;
    const nextLevel = alpha * deseasonalized + (1 - alpha) * (level + phi * trend);
    const nextTrend = beta * (nextLevel - level) + (1 - beta) * phi * trend;
    level = nextLevel;
    trend = nextTrend;
  }

  const forecast = (horizonDays, lastDateKey) => {
    const out = [];
    let phiSum = 0;
    for (let h = 1; h <= horizonDays; h++) {
      phiSum += Math.pow(phi, h);
      const date = shiftDateKey(lastDateKey, h);
      const s = seasonal[weekdayOfKey(date)] || 1;
      const pred = Math.max(0, (level + phiSum * trend) * s);
      out.push(pred);
    }
    return out;
  };

  return { id: "HOLT_WINTERS_DAMPED", label: "Seasonal Sales Trend", fitted, forecast };
}

/**
 * Simple recency-weighted run-rate fallback for short or sparse histories.
 */
function fitWeightedRunRate(series) {
  const values = series.map((d) => d.netRevenue);
  const n = values.length;
  if (!n) {
    return {
      id: "RUN_RATE_EMPTY",
      label: "No Sales History Yet",
      fitted: [],
      forecast: (horizonDays) => Array(horizonDays).fill(0),
    };
  }
  const weights = values.map((_, i) => i + 1);
  const weightSum = weights.reduce((s, w) => s + w, 0);
  const weightedMean = values.reduce((s, v, i) => s + v * weights[i], 0) / weightSum;
  const fitted = values.map(() => Math.max(0, weightedMean));

  return {
    id: "WEIGHTED_RUN_RATE",
    label: "Recent Daily Sales Average",
    fitted,
    forecast: (horizonDays) => Array(horizonDays).fill(Math.max(0, weightedMean)),
  };
}

function computeErrors(actuals, predicted) {
  const n = Math.min(actuals.length, predicted.length);
  if (!n) return { mae: null, rmse: null, wapePercent: null };
  let absErr = 0;
  let sqErr = 0;
  let actualSum = 0;
  for (let i = 0; i < n; i++) {
    const err = actuals[i] - predicted[i];
    absErr += Math.abs(err);
    sqErr += err * err;
    actualSum += actuals[i];
  }
  return {
    mae: round2(absErr / n),
    rmse: round2(Math.sqrt(sqErr / n)),
    wapePercent: actualSum > 0 ? round2((absErr / actualSum) * 100) : null,
  };
}

/**
 * Forecast daily business revenue and invoice volume with automatic backtesting and confidence bounds.
 */
function forecastBusinessSales(activeDailySeries, horizonDays, lastDateKey) {
  const n = activeDailySeries.length;
  const revenueValues = activeDailySeries.map((d) => d.netRevenue);
  const invoiceValues = activeDailySeries.map((d) => d.invoiceCount);

  let selectedModel = fitWeightedRunRate(activeDailySeries);
  let metrics = { mae: null, rmse: null, wapePercent: null, evaluationDays: 0 };

  if (n >= 21) {
    const evalLen = Math.min(14, Math.max(5, Math.floor(n / 3)));
    const trainSeries = activeDailySeries.slice(0, n - evalLen);
    const holdoutActuals = revenueValues.slice(n - evalLen);
    const trainLastDate = trainSeries[trainSeries.length - 1].date;

    const candidates = [
      { fit: fitRidgeRegression, score: Infinity },
      { fit: fitHoltWintersWeekday, score: Infinity },
    ];

    let bestCandidate = null;
    for (const candidate of candidates) {
      const fittedTrain = candidate.fit(trainSeries);
      if (!fittedTrain) continue;
      const holdoutPreds = fittedTrain.forecast(evalLen, trainLastDate);
      const err = computeErrors(holdoutActuals, holdoutPreds);
      const score = err.mae ?? Infinity;
      if (score < (bestCandidate?.score ?? Infinity)) {
        bestCandidate = { fit: candidate.fit, err, score };
      }
    }

    if (bestCandidate) {
      const fullFit = bestCandidate.fit(activeDailySeries);
      if (fullFit) {
        selectedModel = fullFit;
        metrics = { ...bestCandidate.err, evaluationDays: evalLen };
      }
    }
  } else if (n >= 10) {
    const hw = fitHoltWintersWeekday(activeDailySeries);
    if (hw) {
      selectedModel = hw;
      const err = computeErrors(revenueValues, hw.fitted);
      metrics = { ...err, evaluationDays: n };
    }
  } else if (n > 0) {
    const err = computeErrors(revenueValues, selectedModel.fitted);
    metrics = { ...err, evaluationDays: n };
  }

  const futureRevenue = selectedModel.forecast(horizonDays, lastDateKey);

  // Estimate residual standard deviation for 80% / 90% prediction bands
  const residuals = revenueValues.map((v, i) => v - (selectedModel.fitted[i] ?? v));
  const residualStd =
    residuals.length > 2
      ? Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / Math.max(1, residuals.length - 2))
      : mean(revenueValues) * 0.25;

  // Avg order value and invoice count forecast
  const totalRev = revenueValues.reduce((s, v) => s + v, 0);
  const totalInv = invoiceValues.reduce((s, v) => s + v, 0);
  const avgOrderValue = totalInv > 0 ? totalRev / totalInv : 0;

  const dailyForecast = futureRevenue.map((predRev, idx) => {
    const h = idx + 1;
    const date = shiftDateKey(lastDateKey, h);
    // Interval widens gently with sqrt(horizon), capped so sparse data stays readable
    const margin = Math.min(predRev * 1.2 + residualStd * 0.5, 1.28 * residualStd * Math.sqrt(Math.min(h, 14)));
    const predictedRevenue = round2(predRev);
    const lowerBound = round2(Math.max(0, predRev - margin));
    const upperBound = round2(predRev + margin);
    const predictedInvoices = avgOrderValue > 0 ? round2(predictedRevenue / avgOrderValue) : 0;
    return {
      date,
      dayOfWeek: weekdayOfKey(date),
      predictedRevenue,
      lowerBound,
      upperBound,
      predictedInvoices,
    };
  });

  const predictedTotalRevenue = round2(dailyForecast.reduce((s, d) => s + d.predictedRevenue, 0));
  const lowerTotalRevenue = round2(dailyForecast.reduce((s, d) => s + d.lowerBound, 0));
  const upperTotalRevenue = round2(dailyForecast.reduce((s, d) => s + d.upperBound, 0));
  const predictedTotalInvoices = Math.round(dailyForecast.reduce((s, d) => s + d.predictedInvoices, 0));

  const priorWindow = revenueValues.slice(-horizonDays);
  const priorPeriodRevenue = round2(priorWindow.reduce((s, v) => s + v, 0));
  // Normalize comparison if history is shorter than requested horizon
  const priorAnnualizedForHorizon =
    priorWindow.length > 0 && priorWindow.length < horizonDays
      ? round2((priorPeriodRevenue / priorWindow.length) * horizonDays)
      : priorPeriodRevenue;

  const growthPercent =
    priorAnnualizedForHorizon > 0
      ? round2(((predictedTotalRevenue - priorAnnualizedForHorizon) / priorAnnualizedForHorizon) * 100)
      : predictedTotalRevenue > 0
        ? 100
        : 0;

  const activeSalesDays = invoiceValues.filter((c) => c > 0).length;
  const confidence =
    activeSalesDays >= 18 && n >= 28 && (metrics.wapePercent === null || metrics.wapePercent <= 45)
      ? "HIGH"
      : activeSalesDays >= 6 && n >= 10
        ? "MEDIUM"
        : "LOW";

  const explanation =
    n === 0
      ? "No bills were found in this period yet. Create a few sales invoices to see your forecast."
      : confidence === "LOW"
        ? `Estimated using your recent sales average (${activeSalesDays} selling days found). Accuracy will improve automatically as more daily bills are recorded.`
        : `Forecast checked against your last ${metrics.evaluationDays} days of real bills (typical daily swing: ±₹${Math.round(metrics.mae ?? 0).toLocaleString("en-IN")}).`;

  return {
    selectedModel: selectedModel.id,
    modelLabel: selectedModel.label,
    confidence,
    metrics,
    avgOrderValue: round2(avgOrderValue),
    predictedTotalRevenue,
    lowerTotalRevenue,
    upperTotalRevenue,
    predictedTotalInvoices,
    priorPeriodRevenue: priorAnnualizedForHorizon,
    growthPercent,
    explanation,
    historicalWithFit: activeDailySeries.map((d, i) => ({
      date: d.date,
      actualRevenue: d.netRevenue,
      fittedRevenue: round2(selectedModel.fitted[i] ?? d.netRevenue),
      invoiceCount: d.invoiceCount,
      unitsSold: d.unitsSold,
    })),
    dailyForecast,
  };
}

module.exports = {
  fitRidgeRegression,
  fitHoltWintersWeekday,
  fitWeightedRunRate,
  forecastBusinessSales,
};
