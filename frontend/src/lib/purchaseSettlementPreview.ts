export function purchaseSettlementPreview(outstanding: number, amount: string) {
  if (!amount.trim()) return null;
  const payment = Number(amount);
  const cents = Math.round(payment * 100);
  if (!Number.isFinite(outstanding) || outstanding <= 0 || !Number.isFinite(payment) || payment <= 0 || !Number.isSafeInteger(cents) || Math.abs(payment * 100 - cents) > 0.000001 || cents > Math.round(outstanding * 100)) return null;
  return { payment: cents / 100, adjustment: (Math.round(outstanding * 100) - cents) / 100, balance: 0 };
}
