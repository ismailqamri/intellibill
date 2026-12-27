"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Boxes,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { getAuthToken } from "@/lib/auth";
import ForecastChart from "./ForecastChart";
import type { ProductPrediction, SalesPredictionOverview, SuggestionItem } from "./types";
import styles from "./sales-prediction.module.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const formatINR = (value: number | null | undefined) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const formatNum = (value: number | null | undefined) =>
  value == null ? "—" : Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function healthBadgeClass(health: ProductPrediction["stockHealth"]) {
  switch (health) {
    case "OUT_OF_STOCK":
    case "CRITICAL_LOW":
      return styles.badgeBad;
    case "REORDER_SOON":
    case "OVERSTOCKED":
      return styles.badgeWarn;
    default:
      return styles.badgeGood;
  }
}

function fsnBadgeClass(fsn: ProductPrediction["fsnClass"]) {
  switch (fsn) {
    case "FAST":
      return styles.badgeGood;
    case "STEADY":
      return styles.badgeInfo;
    case "SLOW":
      return styles.badgeWarn;
    case "DEAD":
      return styles.badgeBad;
  }
}

function priorityBadgeClass(priority: SuggestionItem["priority"]) {
  switch (priority) {
    case "CRITICAL":
      return styles.badgeBad;
    case "HIGH":
      return styles.badgeWarn;
    case "MEDIUM":
      return styles.badgeInfo;
    default:
      return styles.badgeGood;
  }
}

const HEALTH_LABELS: Record<ProductPrediction["stockHealth"], string> = {
  OUT_OF_STOCK: "Out of stock",
  CRITICAL_LOW: "Running out",
  REORDER_SOON: "Order soon",
  OVERSTOCKED: "Too much stock",
  HEALTHY: "Good",
};

const FSN_LABELS: Record<ProductPrediction["fsnClass"], string> = {
  FAST: "Fast seller",
  STEADY: "Regular seller",
  SLOW: "Slow moving",
  DEAD: "Not selling",
};

const PRIORITY_LABELS: Record<SuggestionItem["priority"], string> = {
  CRITICAL: "Urgent",
  HIGH: "Important",
  MEDIUM: "Helpful",
  OPPORTUNITY: "Tip",
};

const CONFIDENCE_LABELS: Record<"HIGH" | "MEDIUM" | "LOW", string> = {
  HIGH: "High reliability",
  MEDIUM: "Medium reliability",
  LOW: "Early estimate",
};

function buildPlainVerdict(p: ProductPrediction, horizonDays: number) {
  if (p.fsnClass === "DEAD") {
    return p.currentStock > 0
      ? `This item has not sold recently and has ${formatNum(p.currentStock)} ${p.unit} sitting on hand. Don't order more — try bundling or discounting it to free up cash.`
      : `This item has no recent sales and zero stock on hand. Only restock if customers specifically ask for it.`;
  }
  if (p.suggestedRestockQty > 0) {
    return `Keep ${formatNum(p.recommendedStockToKeep)} ${p.unit} for the next ${horizonDays} days. You have ${formatNum(p.currentStock)} ${p.unit} right now, so plan to order ${formatNum(p.suggestedRestockQty)} more ${p.unit}.`;
  }
  if (p.fsnClass === "SLOW" && p.excessStockQty > 0) {
    return `You already have more than enough (${formatNum(p.currentStock)} ${p.unit}, about ${formatNum(p.excessStockQty)} extra). Hold off on ordering and consider a promo to clear extra stock.`;
  }
  return `You are well stocked with ${formatNum(p.currentStock)} ${p.unit}, which comfortably covers the ${formatNum(p.recommendedStockToKeep)} ${p.unit} needed over the next ${horizonDays} days.`;
}

function InfoHint({ label, text }: { label: string; text: string }) {
  return (
    <span className={styles.infoWrap}>
      <button
        type="button"
        className={styles.infoBtn}
        aria-label={`About ${label}`}
      >
        i
      </button>
      <span className={styles.infoPopover} role="tooltip">
        {text}
      </span>
    </span>
  );
}

export default function SalesPredictionPage() {
  const router = useRouter();

  const [horizonDays, setHorizonDays] = useState(30);
  const [lookbackDays, setLookbackDays] = useState(90);
  const [leadTimeDays, setLeadTimeDays] = useState(7);
  const [serviceLevel, setServiceLevel] = useState(95);
  const [includeReturns, setIncludeReturns] = useState(true);

  const [data, setData] = useState<SalesPredictionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [activeView, setActiveView] = useState<"outlook" | "stock" | "actions">("outlook");
  const [suggestionTab, setSuggestionTab] = useState<"stock" | "sales">("stock");
  const [search, setSearch] = useState("");
  const [fsnFilter, setFsnFilter] = useState("ALL");
  const [healthFilter, setHealthFilter] = useState("ALL");
  const [tablePage, setTablePage] = useState(1);
  const [selectedProduct, setSelectedProduct] = useState<ProductPrediction | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const PAGE_SIZE = 10;

  const loadPrediction = useCallback(async () => {
    const token = getAuthToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        lookbackDays: String(lookbackDays),
        horizonDays: String(horizonDays),
        leadTimeDays: String(leadTimeDays),
        serviceLevel: String(serviceLevel),
        includeReturns: String(includeReturns),
      });
      const res = await fetch(`${API_URL}/sales-prediction/overview?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Unable to load sales prediction.");
      }
      setData(json.data as SalesPredictionOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load predictions.");
    } finally {
      setLoading(false);
    }
  }, [horizonDays, lookbackDays, leadTimeDays, serviceLevel, includeReturns, router]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) return loadPrediction();
    });
    return () => {
      active = false;
    };
  }, [loadPrediction]);

  async function inspectProduct(product: ProductPrediction) {
    setSelectedProduct(product);
    const token = getAuthToken();
    if (!token) return;
    setDetailLoading(true);
    try {
      const params = new URLSearchParams({
        lookbackDays: String(lookbackDays),
        horizonDays: String(horizonDays),
        leadTimeDays: String(leadTimeDays),
        serviceLevel: String(serviceLevel),
        includeReturns: String(includeReturns),
      });
      const res = await fetch(
        `${API_URL}/sales-prediction/products/${product.productId}?${params}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }
      );
      const json = await res.json();
      if (res.ok && json.success && json.data?.product) {
        setSelectedProduct(json.data.product as ProductPrediction);
      }
    } catch {
      // Keep summary row already open in drawer
    } finally {
      setDetailLoading(false);
    }
  }

  const filteredProducts = useMemo(() => {
    if (!data?.products) return [];
    const term = search.trim().toLowerCase();
    return data.products.filter((p) => {
      if (term && !p.name.toLowerCase().includes(term) && !p.category.toLowerCase().includes(term)) {
        return false;
      }
      if (fsnFilter !== "ALL" && p.fsnClass !== fsnFilter) return false;
      if (healthFilter === "NEEDS_RESTOCK") {
        return p.suggestedRestockQty > 0;
      }
      if (healthFilter !== "ALL" && p.stockHealth !== healthFilter) return false;
      return true;
    });
  }, [data, search, fsnFilter, healthFilter]);

  const activeSuggestions =
    suggestionTab === "stock" ? data?.stockSuggestions || [] : data?.salesSuggestions || [];

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const safePage = Math.min(tablePage, totalPages);
  const pagedProducts = filteredProducts.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );
  const totalSuggestions =
    (data?.stockSuggestions.length || 0) + (data?.salesSuggestions.length || 0);

  const maxWeekdayRev = Math.max(
    1,
    ...(data?.weekdayStats || []).map((w) => w.avgRevenue)
  );

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>
            <Sparkles size={14} /> Smart Business Forecast
          </span>
          <h1>Sales &amp; Stock Planner</h1>
          <p>
            See how much you are likely to sell, how much stock to keep on your shelves, which
            items are moving slowly, and simple steps to grow sales.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link href="/reports" className={styles.secondaryBtn}>
            <BarChart3 size={15} /> Reports
          </Link>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void loadPrediction()}
            disabled={loading}
          >
            <RefreshCw size={15} />
            {loading ? "Updating..." : "Refresh Plan"}
          </button>
        </div>
      </header>

      <section className={styles.card} aria-label="Forecast settings">
        <div className={styles.controlsGrid}>
          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="sp-horizon">Plan ahead for</label>
              <InfoHint
                label="Plan ahead for"
                text="How many upcoming days you want to estimate sales and stock needed for (for example, the next 30 days)."
              />
            </div>
            <select
              id="sp-horizon"
              value={horizonDays}
              onChange={(e) => setHorizonDays(Number(e.target.value))}
            >
              <option value={7}>Next 7 days</option>
              <option value={14}>Next 14 days</option>
              <option value={30}>Next 30 days</option>
              <option value={60}>Next 60 days</option>
              <option value={90}>Next 90 days</option>
            </select>
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="sp-lookback">Look at past sales from</label>
              <InfoHint
                label="Look at past sales from"
                text="How far back to check your past bills to learn your selling pace, busy weekdays, and slow-moving items."
              />
            </div>
            <select
              id="sp-lookback"
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
            >
              <option value={30}>Last 30 days</option>
              <option value={60}>Last 60 days</option>
              <option value={90}>Last 90 days</option>
              <option value={180}>Last 6 months</option>
              <option value={365}>Last 1 year</option>
            </select>
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="sp-leadtime">Supplier delivery time (days)</label>
              <InfoHint
                label="Supplier delivery time"
                text="How many days your supplier usually takes to deliver after you order. Used to alert you before shelves go empty."
              />
            </div>
            <input
              id="sp-leadtime"
              type="number"
              min={1}
              max={60}
              value={leadTimeDays}
              onChange={(e) =>
                setLeadTimeDays(Math.max(1, Math.min(60, Number(e.target.value) || 7)))
              }
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="sp-buffer">Extra safety buffer</label>
              <InfoHint
                label="Extra safety buffer"
                text={"Extra backup stock kept in case sales spike or a delivery is late:\n• Light buffer: Minimal extra stock to keep cash free (okay if you can restock quickly).\n• Standard buffer: Balanced safety cushion for everyday items (Recommended).\n• Heavy buffer: Maximum backup stock so fast-selling or must-have items almost never run out."}
              />
            </div>
            <select
              id="sp-buffer"
              value={serviceLevel}
              onChange={(e) => setServiceLevel(Number(e.target.value))}
            >
              <option value={90}>Light buffer</option>
              <option value={95}>Standard buffer (Recommended)</option>
              <option value={99}>Heavy buffer (Avoid running out)</option>
            </select>
          </div>

          <div className={styles.checkboxGroup}>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={includeReturns}
                onChange={(e) => setIncludeReturns(e.target.checked)}
              />
              Subtract customer returns
            </label>
            <InfoHint
              label="Subtract customer returns"
              text={"When checked, items customers returned are deducted from past sales:\n• Checked (Recommended): Predicts true net sales and avoids over-ordering items that often get returned.\n• Unchecked: Uses total gross billed sales before returns."}
            />
          </div>
        </div>
      </section>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <strong>Could not compute predictions:</strong> {error}
        </div>
      )}

      {data && (
        <>
          <div className={styles.summaryStrip} aria-label="Plain English Summary">
            {data.range.hasInvoices
              ? `At a glance: Expect around ${formatINR(data.kpis.predictedRevenue)} in sales (~${data.kpis.predictedInvoices} bills) over the next ${horizonDays} days. ${
                  data.kpis.totalUnitsToRestock > 0
                    ? `Order ${formatNum(data.kpis.totalUnitsToRestock)} units across ${data.kpis.productsNeedingRestock} low-stock item${data.kpis.productsNeedingRestock === 1 ? "" : "s"}.`
                    : "Current stock covers upcoming demand."
                }${
                  data.kpis.slowMovingCount + data.kpis.deadStockCount > 0
                    ? ` ${formatINR(data.kpis.slowAndDeadCapital)} is tied up in ${data.kpis.slowMovingCount + data.kpis.deadStockCount} slow or unsold items.`
                    : ""
                }`
              : "Create a few sales invoices first to see your upcoming sales forecast and stock recommendations."}
          </div>

          <section className={styles.kpiGrid} aria-label="Sales and stock summary">
            <article className={styles.kpiCard}>
              <div className={styles.kpiLabel}>
                <span>Expected Sales ({horizonDays}d)</span>
                <span
                  className={
                    data.kpis.growthPercent >= 0 ? styles.badgeGood : styles.badgeWarn
                  }
                >
                  {data.kpis.growthPercent >= 0 ? "+" : ""}
                  {data.kpis.growthPercent}% vs recent
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatINR(data.kpis.predictedRevenue)}
              </strong>
              <span className={styles.kpiSub}>
                Usually {formatINR(data.kpis.lowerRevenueBound)} –{" "}
                {formatINR(data.kpis.upperRevenueBound)}
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiLabel}>
                <span>Expected Bills &amp; Avg Bill</span>
                <TrendingUp size={15} />
              </div>
              <strong className={styles.kpiValue}>{data.kpis.predictedInvoices} bills</strong>
              <span className={styles.kpiSub}>
                Average bill size: {formatINR(data.kpis.avgOrderValue)}
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiLabel}>
                <span>Stock to Order Now</span>
                <span
                  className={
                    data.kpis.criticalLowCount > 0 ? styles.badgeBad : styles.badgeGood
                  }
                >
                  {data.kpis.criticalLowCount} urgent
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatNum(data.kpis.totalUnitsToRestock)} units
              </strong>
              <span className={styles.kpiSub}>
                Across {data.kpis.productsNeedingRestock} of {data.products.length} items
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiLabel}>
                <span>Cash Stuck in Slow Items</span>
                <Boxes size={15} />
              </div>
              <strong className={styles.kpiValue}>
                {formatINR(data.kpis.slowAndDeadCapital)}
              </strong>
              <span className={styles.kpiSub}>
                {data.kpis.slowMovingCount} slow moving · {data.kpis.deadStockCount} not selling
              </span>
            </article>
          </section>

          <nav className={styles.mainTabs} aria-label="Sales planner sections">
            <button
              type="button"
              className={activeView === "outlook" ? styles.tabBtnActive : styles.tabBtn}
              onClick={() => setActiveView("outlook")}
            >
              Sales Outlook &amp; Trends
            </button>
            <button
              type="button"
              className={activeView === "stock" ? styles.tabBtnActive : styles.tabBtn}
              onClick={() => setActiveView("stock")}
            >
              Stock to Keep &amp; Slow Items ({data.products.length})
            </button>
            <button
              type="button"
              className={activeView === "actions" ? styles.tabBtnActive : styles.tabBtn}
              onClick={() => setActiveView("actions")}
            >
              Suggested Actions ({totalSuggestions})
            </button>
          </nav>

          {activeView === "outlook" && (
            <>
              <section className={styles.card}>
                <div className={styles.cardHead}>
                  <div>
                    <h2>Daily Sales Outlook</h2>
                    <p>{data.businessForecast.explanation}</p>
                  </div>
                  <div className={styles.metaBar}>
                    <span className={styles.badgeInfo}>{data.businessForecast.modelLabel}</span>
                    <span
                      className={
                        data.businessForecast.confidence === "HIGH"
                          ? styles.badgeGood
                          : data.businessForecast.confidence === "MEDIUM"
                            ? styles.badgeWarn
                            : styles.badge
                      }
                    >
                      {CONFIDENCE_LABELS[data.businessForecast.confidence]}
                    </span>
                    {data.businessForecast.metrics.mae !== null && (
                      <span className={styles.badge}>
                        Typical swing: ±{formatINR(data.businessForecast.metrics.mae)}/day
                      </span>
                    )}
                    {data.businessForecast.metrics.wapePercent !== null && (
                      <span className={styles.badge}>
                        Past accuracy: ~{Math.max(0, Math.round(100 - data.businessForecast.metrics.wapePercent))}%
                      </span>
                    )}
                  </div>
                </div>

                <ForecastChart
                  historical={data.businessForecast.historicalWithFit}
                  forecast={data.businessForecast.dailyForecast}
                />
              </section>

              <div className={styles.splitGrid}>
                <section className={styles.card}>
                  <div className={styles.cardHead}>
                    <div>
                      <h2>Busiest Days of the Week</h2>
                      <p>Average daily sales so you can stock up before busy days.</p>
                    </div>
                  </div>
                  {data.weekdayStats.map((w) => (
                    <div key={w.dayOfWeek} className={styles.weekdayRow}>
                      <strong>{w.label}</strong>
                      <div className={styles.barTrack}>
                        <div
                          className={styles.barFill}
                          style={{ width: `${Math.round((w.avgRevenue / maxWeekdayRev) * 100)}%` }}
                        />
                      </div>
                      <span style={{ textAlign: "right" }}>{formatINR(w.avgRevenue)}</span>
                    </div>
                  ))}
                </section>

                <section className={styles.card}>
                  <div className={styles.cardHead}>
                    <div>
                      <h2>Sales by Category</h2>
                      <p>How each product group is trending and how much stock to add.</p>
                    </div>
                  </div>
                  <div className={styles.tableScroll}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th>Recent Sales</th>
                          <th>Trend</th>
                          <th>Expected ({horizonDays}d)</th>
                          <th>To Order / Slow</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.categories.map((cat) => (
                          <tr key={cat.category}>
                            <td>
                              <strong>{cat.category}</strong>
                              <span className={styles.subCell}>{cat.productCount} items</span>
                            </td>
                            <td>{formatINR(cat.totalRevenue)}</td>
                            <td>
                              <span
                                className={
                                  cat.growthPercent >= 0 ? styles.badgeGood : styles.badgeWarn
                                }
                              >
                                {cat.growthPercent >= 0 ? "+" : ""}
                                {cat.growthPercent}%
                              </span>
                            </td>
                            <td>
                              <strong>{formatINR(cat.predictedRevenue)}</strong>
                              <span className={styles.subCell}>
                                {formatNum(cat.predictedUnits)} units
                              </span>
                            </td>
                            <td>
                              {cat.suggestedRestockUnits > 0
                                ? `Order ${cat.suggestedRestockUnits}`
                                : "Stock OK"}
                              {cat.slowOrDeadCount > 0 && (
                                <span className={styles.subCell}>
                                  {cat.slowOrDeadCount} slow/unsold
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}

          {activeView === "actions" && (
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h2>Suggested Actions for Your Business</h2>
                  <p>
                    Practical steps to avoid running out of popular items, reduce slow stock, and
                    increase sales.
                  </p>
                </div>
                <div className={styles.tabs}>
                  <button
                    type="button"
                    className={suggestionTab === "stock" ? styles.tabBtnActive : styles.tabBtn}
                    onClick={() => setSuggestionTab("stock")}
                  >
                    Stock Management ({data.stockSuggestions.length})
                  </button>
                  <button
                    type="button"
                    className={suggestionTab === "sales" ? styles.tabBtnActive : styles.tabBtn}
                    onClick={() => setSuggestionTab("sales")}
                  >
                    Sales Tips ({data.salesSuggestions.length})
                  </button>
                </div>
              </div>

              {activeSuggestions.length === 0 ? (
                <p className={styles.muted}>
                  Everything looks balanced here right now — no urgent actions needed.
                </p>
              ) : (
                <div className={styles.suggestionsGrid}>
                  {activeSuggestions.map((item) => (
                    <article key={item.id} className={styles.suggestionCard}>
                      <div className={styles.suggestionTop}>
                        <span className={priorityBadgeClass(item.priority)}>
                          {item.priority === "CRITICAL" && <AlertTriangle size={12} />}
                          {PRIORITY_LABELS[item.priority]}
                        </span>
                        <span className={styles.badge}>
                          {item.metricLabel}: {item.metricValue}
                        </span>
                      </div>
                      <h3>{item.title}</h3>
                      <p>{item.summary}</p>
                      <div className={styles.suggestionAction}>{item.action}</div>
                      <div className={styles.suggestionFoot}>
                        <span className={styles.muted}>
                          {item.products.length > 0
                            ? `Items: ${item.products
                                .slice(0, 2)
                                .map((p) => p.name)
                                .join(", ")}`
                            : "Overall shop insight"}
                        </span>
                        <Link href={item.linkHref} className={styles.secondaryBtn}>
                          {item.linkLabel} <ArrowUpRight size={14} />
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeView === "stock" && (
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h2>How Much Stock to Keep (Item by Item)</h2>
                  <p>
                    Stock needed for the next {horizonDays} days (with safety buffer for{" "}
                    {leadTimeDays}-day deliveries) and slow-moving item alerts.
                  </p>
                </div>
                <div className={styles.tableFilters}>
                  <input
                    type="search"
                    placeholder="Search item or category…"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setTablePage(1);
                    }}
                  />
                  <select
                    value={fsnFilter}
                    onChange={(e) => {
                      setFsnFilter(e.target.value);
                      setTablePage(1);
                    }}
                  >
                    <option value="ALL">All selling speeds</option>
                    <option value="FAST">Fast sellers ({data.kpis.fastMovingCount})</option>
                    <option value="STEADY">Regular sellers</option>
                    <option value="SLOW">Slow moving ({data.kpis.slowMovingCount})</option>
                    <option value="DEAD">Not selling ({data.kpis.deadStockCount})</option>
                  </select>
                  <select
                    value={healthFilter}
                    onChange={(e) => {
                      setHealthFilter(e.target.value);
                      setTablePage(1);
                    }}
                  >
                    <option value="ALL">All stock levels</option>
                    <option value="NEEDS_RESTOCK">Need to order</option>
                    <option value="OUT_OF_STOCK">Out of stock</option>
                    <option value="CRITICAL_LOW">Running out</option>
                    <option value="OVERSTOCKED">Too much stock</option>
                    <option value="HEALTHY">Good</option>
                  </select>
                </div>
              </div>

              <div className={styles.tableScroll}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>How It Sells</th>
                      <th>In Stock Now</th>
                      <th>Keep for Next {horizonDays}d</th>
                      <th>Order Now</th>
                      <th>Expected Sales ({horizonDays}d)</th>
                      <th>Will Last</th>
                      <th>Status</th>
                      <th>Plan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedProducts.map((p) => (
                      <tr key={p.productId}>
                        <td>
                          <strong>{p.name}</strong>
                          <span className={styles.subCell}>
                            {p.category} · {formatINR(p.price)} / {p.unit}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {p.abcClass === "A" && (
                              <span className={styles.badgeInfo}>Top seller</span>
                            )}
                            <span className={fsnBadgeClass(p.fsnClass)}>
                              {FSN_LABELS[p.fsnClass]}
                            </span>
                          </div>
                          <span className={styles.subCell}>
                            {p.netUnitsSold > 0
                              ? `${formatNum(p.netUnitsSold)} sold recently`
                              : "0 sold recently"}
                          </span>
                        </td>
                        <td>
                          <strong>{formatNum(p.currentStock)}</strong>
                          <span className={styles.subCell}>Alert below {p.reorderLevel}</span>
                        </td>
                        <td>
                          <strong>{formatNum(p.recommendedStockToKeep)}</strong>
                          <span className={styles.subCell}>
                            Incl. {p.safetyStockRecommended} safety buffer
                          </span>
                        </td>
                        <td>
                          {p.suggestedRestockQty > 0 ? (
                            <strong style={{ color: "var(--ib-bad)" }}>
                              Order {formatNum(p.suggestedRestockQty)}
                            </strong>
                          ) : p.excessStockQty > 0 ? (
                            <span className={styles.muted}>
                              {formatNum(p.excessStockQty)} extra
                            </span>
                          ) : (
                            <span>Enough</span>
                          )}
                        </td>
                        <td>
                          <strong>{formatNum(p.predictedUpcomingDemand)}</strong>
                          <span className={styles.subCell}>{formatINR(p.predictedRevenue)} est.</span>
                        </td>
                        <td>
                          <strong>
                            {p.daysOfStockLeft == null
                              ? "No recent sales"
                              : `~${p.daysOfStockLeft} days`}
                          </strong>
                          <span className={styles.subCell}>
                            {p.lastSoldDate
                              ? p.daysSinceLastSale === 0
                                ? "Sold today"
                                : `Sold ${p.daysSinceLastSale}d ago`
                              : "No sales in window"}
                          </span>
                        </td>
                        <td>
                          <span className={healthBadgeClass(p.stockHealth)}>
                            {HEALTH_LABELS[p.stockHealth]}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={() => void inspectProduct(p)}
                          >
                            View Plan
                          </button>
                        </td>
                      </tr>
                    ))}
                    {pagedProducts.length === 0 && (
                      <tr>
                        <td colSpan={9} className={styles.muted}>
                          No items match your search or filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {filteredProducts.length > PAGE_SIZE && (
                <div className={styles.pagination}>
                  <span>
                    Showing {(safePage - 1) * PAGE_SIZE + 1}–
                    {Math.min(safePage * PAGE_SIZE, filteredProducts.length)} of{" "}
                    {filteredProducts.length} items
                  </span>
                  <div className={styles.paginationBtns}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={safePage <= 1}
                      onClick={() => setTablePage((prev) => Math.max(1, prev - 1))}
                    >
                      Previous
                    </button>
                    <span>
                      Page {safePage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={safePage >= totalPages}
                      onClick={() => setTablePage((prev) => Math.min(totalPages, prev + 1))}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {selectedProduct && (
        <div
          className={styles.drawerBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Stock plan for ${selectedProduct.name}`}
          onClick={() => setSelectedProduct(null)}
        >
          <div className={styles.drawer} onClick={(e) => e.stopPropagation()}>
            <div className={styles.cardHead}>
              <div>
                <span className={styles.eyebrow}>
                  {selectedProduct.abcClass === "A" ? "Top Seller · " : ""}
                  {FSN_LABELS[selectedProduct.fsnClass]}
                </span>
                <h2>{selectedProduct.name}</h2>
                <p>{selectedProduct.fsnReason}</p>
              </div>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setSelectedProduct(null)}
              >
                Close
              </button>
            </div>

            {detailLoading && <p className={styles.muted}>Updating details…</p>}

            <div className={styles.card} style={{ padding: 14 }}>
              <strong>What you should do</strong>
              <p style={{ margin: 0, fontSize: 13 }}>
                {buildPlainVerdict(selectedProduct, horizonDays)}
              </p>
            </div>

            <div className={styles.detailGrid}>
              <div className={styles.detailBox}>
                <span>In Stock Now</span>
                <strong>
                  {formatNum(selectedProduct.currentStock)} {selectedProduct.unit}
                </strong>
              </div>
              <div className={styles.detailBox}>
                <span>Recommended Stock to Keep</span>
                <strong>
                  {formatNum(selectedProduct.recommendedStockToKeep)} {selectedProduct.unit}
                </strong>
              </div>
              <div className={styles.detailBox}>
                <span>Expected Sales ({horizonDays}d)</span>
                <strong>
                  {formatNum(selectedProduct.predictedUpcomingDemand)} {selectedProduct.unit}
                </strong>
              </div>
              <div className={styles.detailBox}>
                <span>Suggested Order</span>
                <strong>
                  {selectedProduct.suggestedRestockQty > 0
                    ? `Order ${formatNum(selectedProduct.suggestedRestockQty)} ${selectedProduct.unit}`
                    : "None needed"}
                </strong>
              </div>
              <div className={styles.detailBox}>
                <span>Safety Buffer / Suggested Alert</span>
                <strong>
                  {selectedProduct.safetyStockRecommended} / {selectedProduct.recommendedReorderLevel}
                </strong>
              </div>
              <div className={styles.detailBox}>
                <span>Sold Recently</span>
                <strong>
                  {formatNum(selectedProduct.netUnitsSold)} ({formatINR(selectedProduct.netRevenue)})
                </strong>
              </div>
            </div>

            <div className={styles.card} style={{ padding: 14 }}>
              <strong>How we calculated this</strong>
              <p className={styles.muted}>
                At your recent pace (~{selectedProduct.predictedDailyDemand} {selectedProduct.unit}/day),
                you will likely sell about {selectedProduct.predictedUpcomingDemand}{" "}
                {selectedProduct.unit} over the next {horizonDays} days. We add{" "}
                {selectedProduct.safetyStockRecommended} {selectedProduct.unit} as a safety cushion
                while waiting up to {selectedProduct.leadTimeDays} days for supplier delivery.
              </p>
              {selectedProduct.tiedUpCapital > 0 && (
                <p className={styles.muted}>
                  Estimated cash tied up in extra/slow stock:{" "}
                  <b>{formatINR(selectedProduct.tiedUpCapital)}</b> (
                  {selectedProduct.unitCostSource === "PURCHASE_COST"
                    ? "using your latest purchase price"
                    : "estimated at 75% of selling price"}
                  ).
                </p>
              )}
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href="/purchases" className={styles.primaryBtn}>
                Order from Supplier
              </Link>
              <Link href="/inventory" className={styles.secondaryBtn}>
                Edit Item / Alert Level
              </Link>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
