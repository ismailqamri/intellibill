export function productStockLabel(product: { stock?: number | null; stockRecorded?: boolean; unit?: string }) {
  const { stock, stockRecorded, unit } = product;
  if (stockRecorded === false || typeof stock !== "number" || !Number.isFinite(stock)) {
    return "Stock information unavailable";
  }
  const quantity = stock.toLocaleString("en-IN", { maximumSignificantDigits: 21 });
  const label = unit?.trim();
  return `Available stock: ${quantity}${label ? ` ${label}` : ""}`;
}
