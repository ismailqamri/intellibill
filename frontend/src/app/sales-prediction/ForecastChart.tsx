"use client";

import { useMemo, useState } from "react";
import type { DailyForecastPoint, DailyHistoryPoint } from "./types";
import styles from "./sales-prediction.module.css";

const formatINR = (value: number) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

type ChartPoint = {
  date: string;
  kind: "history" | "forecast";
  actual: number | null;
  fitted: number | null;
  predicted: number | null;
  lower: number | null;
  upper: number | null;
  invoices: number;
};

export default function ForecastChart({
  historical,
  forecast,
}: {
  historical: DailyHistoryPoint[];
  forecast: DailyForecastPoint[];
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const points = useMemo<ChartPoint[]>(() => {
    const recentHist = historical.slice(-45);
    const histPts: ChartPoint[] = recentHist.map((d) => ({
      date: d.date,
      kind: "history",
      actual: d.actualRevenue,
      fitted: d.fittedRevenue,
      predicted: null,
      lower: null,
      upper: null,
      invoices: d.invoiceCount,
    }));

    const forecastPts: ChartPoint[] = forecast.map((d) => ({
      date: d.date,
      kind: "forecast",
      actual: null,
      fitted: null,
      predicted: d.predictedRevenue,
      lower: d.lowerBound,
      upper: d.upperBound,
      invoices: d.predictedInvoices,
    }));

    return [...histPts, ...forecastPts];
  }, [historical, forecast]);

  if (!points.length) {
    return <p className={styles.muted}>No sales history or forecast points available yet.</p>;
  }

  const width = 920;
  const height = 235;
  const padLeft = 72;
  const padRight = 20;
  const padTop = 16;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(
    100,
    ...points.flatMap((p) => [p.actual ?? 0, p.fitted ?? 0, p.upper ?? 0, p.predicted ?? 0])
  );

  const x = (i: number) =>
    padLeft + (points.length > 1 ? (i / (points.length - 1)) * plotW : plotW / 2);
  const y = (val: number) => padTop + plotH - (val / maxVal) * plotH;

  const buildPath = (extractor: (p: ChartPoint) => number | null) => {
    let d = "";
    points.forEach((pt, idx) => {
      const val = extractor(pt);
      if (val === null) return;
      d += `${d ? " L " : "M "}${x(idx).toFixed(1)} ${y(val).toFixed(1)}`;
    });
    return d;
  };

  const actualPath = buildPath((p) => p.actual);
  const fittedPath = buildPath((p) => p.fitted);

  // Connect forecast smoothly from last historical actual/fitted if present
  const firstForecastIdx = points.findIndex((p) => p.kind === "forecast");
  const bridgePt = firstForecastIdx > 0 ? points[firstForecastIdx - 1] : null;
  const forecastPath = (() => {
    let d = "";
    if (bridgePt && firstForecastIdx > 0) {
      const startVal = bridgePt.actual ?? bridgePt.fitted ?? 0;
      d = `M ${x(firstForecastIdx - 1).toFixed(1)} ${y(startVal).toFixed(1)}`;
    }
    points.forEach((pt, idx) => {
      if (pt.predicted === null) return;
      d += `${d ? " L " : "M "}${x(idx).toFixed(1)} ${y(pt.predicted).toFixed(1)}`;
    });
    return d;
  })();

  const bandPolygon = (() => {
    const forecastIndices = points
      .map((pt, idx) => (pt.lower !== null && pt.upper !== null ? idx : -1))
      .filter((idx) => idx >= 0);
    if (forecastIndices.length < 2) return "";
    const upperPts = forecastIndices.map(
      (idx) => `${x(idx).toFixed(1)},${y(points[idx].upper ?? 0).toFixed(1)}`
    );
    const lowerPts = [...forecastIndices]
      .reverse()
      .map((idx) => `${x(idx).toFixed(1)},${y(points[idx].lower ?? 0).toFixed(1)}`);
    return [...upperPts, ...lowerPts].join(" ");
  })();

  const tickFractions = [0, 0.25, 0.5, 0.75, 1];
  const labelIndices = Array.from(
    new Set([
      0,
      Math.floor((points.length - 1) * 0.25),
      Math.floor((points.length - 1) * 0.5),
      Math.floor((points.length - 1) * 0.75),
      points.length - 1,
    ])
  );

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredX = hoverIdx !== null ? x(hoverIdx) : null;
  const hoveredVal = hovered ? (hovered.actual ?? hovered.predicted ?? 0) : 0;
  const hoveredY = hovered !== null ? y(hoveredVal) : null;
  const tooltipLeftPct = hoveredX !== null ? (hoveredX / width) * 100 : 0;
  const tooltipTopPct =
    hoveredY !== null ? Math.max(14, Math.min(82, (hoveredY / height) * 100)) : 0;
  const flipTooltipLeft = tooltipLeftPct > 68;

  return (
    <div>
      <div className={styles.chartLegend}>
        <span>
          <i className={styles.dotActual} /> Past Daily Sales
        </span>
        <span>
          <i className={styles.dotFitted} /> Past Trend Estimate
        </span>
        <span>
          <i className={styles.dotForecast} /> Expected Daily Sales
        </span>
        <span>
          <i className={styles.dotBand} /> Likely Sales Range
        </span>
      </div>

      <div className={styles.chartWrap}>
        <div className={styles.chartInner}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className={styles.chartSvg}
            role="img"
            aria-label="Daily actual and predicted sales revenue chart"
            onMouseLeave={() => setHoverIdx(null)}
          >
          {tickFractions.map((f) => {
            const val = maxVal * f;
            const yPos = y(val);
            return (
              <g key={f}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={yPos}
                  y2={yPos}
                  stroke="var(--ib-line)"
                  strokeDasharray={f === 0 ? undefined : "3 4"}
                />
                <text
                  x={padLeft - 10}
                  y={yPos + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--ib-ink-soft)"
                >
                  {formatINR(val)}
                </text>
              </g>
            );
          })}

          {firstForecastIdx > 0 && (
            <line
              x1={x(firstForecastIdx - 0.5)}
              x2={x(firstForecastIdx - 0.5)}
              y1={padTop}
              y2={padTop + plotH}
              stroke="var(--ib-accent)"
              strokeDasharray="4 4"
              strokeOpacity="0.6"
            />
          )}

          {bandPolygon && (
            <polygon points={bandPolygon} fill="#0d9488" fillOpacity="0.14" />
          )}

          {fittedPath && (
            <path
              d={fittedPath}
              fill="none"
              stroke="#c77d33"
              strokeWidth="1.8"
              strokeDasharray="5 4"
            />
          )}

          {actualPath && (
            <path d={actualPath} fill="none" stroke="#2563eb" strokeWidth="2.2" />
          )}

          {forecastPath && (
            <path d={forecastPath} fill="none" stroke="#0d9488" strokeWidth="2.4" />
          )}

          {hoveredX !== null && (
            <line
              x1={hoveredX}
              x2={hoveredX}
              y1={padTop}
              y2={padTop + plotH}
              stroke="var(--ib-ink-soft)"
              strokeDasharray="3 3"
              strokeOpacity="0.5"
            />
          )}

          {points.map((pt, idx) => {
            const cx = x(idx);
            const activeVal = pt.actual ?? pt.predicted;
            return (
              <g key={pt.date}>
                {activeVal !== null && (
                  <circle
                    cx={cx}
                    cy={y(activeVal)}
                    r={hoverIdx === idx ? 5 : 2.8}
                    fill={pt.kind === "history" ? "#2563eb" : "#0d9488"}
                  />
                )}
                <rect
                  x={cx - plotW / Math.max(1, points.length) / 2}
                  y={padTop}
                  width={Math.max(8, plotW / Math.max(1, points.length))}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            );
          })}

          {labelIndices.map((idx) => (
            <text
              key={points[idx].date}
              x={x(idx)}
              y={height - 14}
              fontSize="11"
              textAnchor="middle"
              fill="var(--ib-ink-soft)"
            >
              {points[idx].date.slice(5)}
            </text>
          ))}
          </svg>

          {hovered && hoveredX !== null && hoveredY !== null && (
            <div
              className={styles.chartTooltip}
              style={{
                left: `${tooltipLeftPct}%`,
                top: `${tooltipTopPct}%`,
                transform: flipTooltipLeft
                  ? "translate(calc(-100% - 12px), -50%)"
                  : "translate(12px, -50%)",
              }}
            >
              <strong>{hovered.date}</strong>
              {hovered.kind === "history" ? (
                <>
                  <span>Sold: {formatINR(hovered.actual ?? 0)}</span>
                  <span>Trend estimate: {formatINR(hovered.fitted ?? 0)}</span>
                  <span>Bills: {hovered.invoices}</span>
                </>
              ) : (
                <>
                  <span>Expected: {formatINR(hovered.predicted ?? 0)}</span>
                  <span>
                    Likely range: {formatINR(hovered.lower ?? 0)} – {formatINR(hovered.upper ?? 0)}
                  </span>
                  <span>Est. bills: {hovered.invoices.toFixed(1)}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
