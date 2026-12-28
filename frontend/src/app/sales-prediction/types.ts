export type DailyHistoryPoint = {
  date: string;
  actualRevenue: number;
  fittedRevenue: number;
  invoiceCount: number;
  unitsSold: number;
};

export type DailyForecastPoint = {
  date: string;
  dayOfWeek: number;
  predictedRevenue: number;
  lowerBound: number;
  upperBound: number;
  predictedInvoices: number;
};

export type BusinessForecast = {
  selectedModel: string;
  modelLabel: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  metrics: {
    mae: number | null;
    rmse: number | null;
    wapePercent: number | null;
    evaluationDays: number;
  };
  avgOrderValue: number;
  predictedTotalRevenue: number;
  lowerTotalRevenue: number;
  upperTotalRevenue: number;
  predictedTotalInvoices: number;
  priorPeriodRevenue: number;
  growthPercent: number;
  explanation: string;
  historicalWithFit: DailyHistoryPoint[];
  dailyForecast: DailyForecastPoint[];
};

export type WeekdayStat = {
  dayOfWeek: number;
  label: string;
  fullLabel: string;
  avgRevenue: number;
  avgInvoices: number;
  index: number;
};

export type CategoryPrediction = {
  category: string;
  productCount: number;
  totalUnitsSold: number;
  totalRevenue: number;
  currentStockUnits: number;
  growthPercent: number;
  predictedRevenue: number;
  predictedUnits: number;
  suggestedRestockUnits: number;
  slowOrDeadCount: number;
};

export type SuggestionItem = {
  id: string;
  type: string;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "OPPORTUNITY";
  title: string;
  summary: string;
  action: string;
  metricLabel: string;
  metricValue: string;
  linkHref: string;
  linkLabel: string;
  products: Array<{
    productId: string;
    name: string;
    suggestedQty: number;
  }>;
};

export type ProductPrediction = {
  productId: string;
  name: string;
  category: string;
  price: number;
  unit: string;
  currentStock: number;
  reorderLevel: number;
  estimatedUnitCost: number | null;
  grossUnitsSold: number;
  returnedUnits: number;
  netUnitsSold: number;
  netRevenue: number;
  activeSellingDays: number;
  lastSoldDate: string | null;
  daysSinceLastSale: number | null;
  demandPattern: "REGULAR" | "INTERMITTENT" | "ZERO";
  forecastMethod: string;
  predictedDailyDemand: number;
  predictedUpcomingDemand: number;
  leadTimeDays: number;
  leadTimeDemand: number;
  safetyStockRecommended: number;
  recommendedStockToKeep: number;
  recommendedReorderLevel: number;
  suggestedRestockQty: number;
  excessStockQty: number;
  daysOfStockLeft: number | null;
  predictedRevenue: number;
  abcClass: "A" | "B" | "C";
  fsnClass: "FAST" | "STEADY" | "SLOW" | "DEAD";
  fsnReason: string;
  turnoverRatio: number;
  sellingFrequencyPercent: number;
  stockHealth: "OUT_OF_STOCK" | "CRITICAL_LOW" | "REORDER_SOON" | "OVERSTOCKED" | "HEALTHY";
  stockValue: number;
  tiedUpCapital: number;
  unitCostSource: "PURCHASE_COST" | "ESTIMATED_MRP_75PCT";
  recentDailyUnits?: Array<{ date: string; units: number; revenue: number }>;
  dailyUnits?: Array<{ date: string; units: number; revenue: number }>;
};

export type SalesPredictionOverview = {
  generatedAt: string;
  parameters: {
    lookbackDays: number;
    horizonDays: number;
    leadTimeDays: number;
    serviceLevel: number;
    includeReturns: boolean;
  };
  range: {
    from: string;
    to: string;
    lookbackDays: number;
    activeStartDate: string;
    activeSpanDays: number;
    hasInvoices: boolean;
    includeReturns: boolean;
    totalInvoicesInWindow: number;
  };
  kpis: {
    predictedRevenue: number;
    lowerRevenueBound: number;
    upperRevenueBound: number;
    growthPercent: number;
    predictedInvoices: number;
    avgOrderValue: number;
    totalUnitsToRestock: number;
    productsNeedingRestock: number;
    criticalLowCount: number;
    slowMovingCount: number;
    deadStockCount: number;
    fastMovingCount: number;
    slowAndDeadCapital: number;
  };
  businessForecast: BusinessForecast;
  weekdayStats: WeekdayStat[];
  categories: CategoryPrediction[];
  stockSuggestions: SuggestionItem[];
  salesSuggestions: SuggestionItem[];
  products: ProductPrediction[];
};
