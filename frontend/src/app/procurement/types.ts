export type Product = { _id: string; name: string; stock: number; reorderLevel: number };
export type Supplier = { _id: string; name: string };
export type Policy = { _id: string; product: string; supplier: string; leadTimeDays: number; moq: number; packSize: number; safetyStock: number; preferred: boolean; active: boolean };
export type Day = { date: string; quantitySold: number | null; observation: string };
export type Evaluation = { windows?: { daily: { date: string; actual: number; predicted: number }[] }[]; status: string; sampleCount: number; windowCount: number; mae: number | null; wapePercent: number | null; actualDemand: number | null; predictedDemand: number | null; explanation: string };
export type Forecast = { productId: string; productName: string; startDate: string; endDate: string; horizon: number; status: string; method: string | null; totalDemand: number | null; daily: { date: string; quantity: number }[]; observationsUsed: number; explanation: string; limitations: string[]; dataQuality: { status: string; flags: string[]; recentConsecutiveDays: number }; backtest: Evaluation | null };
export type Run = { _id: string; createdAt: string; horizon: number; range: { from: string; to: string }; results: Forecast[]; histories?: { productId: string; daily: Day[] }[] };
export type Recommendation = { _id: string; status: 'Draft' | 'Reviewed' | 'Approved' | 'Rejected'; revision: number; createdAt: string; stockObservedAt: string; forecastRun: string; policySnapshot?: Policy | null; audit?: { status: string; at: string }[]; calculation: {
    calculationVersion?: string;
    demandOutlook?: { horizon: number; totalDemand: number | null; status: string }[];
    stockCoverage?: { status: string; days: number | null; horizonDays: number | null; firstShortageDay?: number | null; explanation?: string };
    reliability?: { status: string; observations: number; evaluationSamples: number; evaluationWindows: number; mae: number | null; flags: string[]; explanation: string };
    productId: string; productName: string; currentStock: number; reorderLevel: number; status: string; priority: string | null; supplier: { id: string; name: string } | null; leadTimeDays: number | null; safetyStock: number | null; reviewPeriodDays: number; targetStock: number | null; suggestedOrderQuantity: number | null; rawOrderQuantity?: number; moq?: number; packSize?: number; moqAdjustedQuantity?: number; daysToStockout?: number | null; inventoryPositionEstimate?: number; estimatedPurchaseCost: number | null; costExplanation: string; explanation: string; assumptions: { basis: string; explanation: string; operationalDataMissing: string[] }; forecast?: Forecast;
} };
export type Page<T> = { items: T[]; page: number; limit: number; hasMore: boolean };
