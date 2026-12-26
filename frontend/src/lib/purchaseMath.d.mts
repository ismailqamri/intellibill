export function purchaseMoneyInput(value: unknown): number | null;

export function reconcileSupplierPayable(beforeRoundOff: number, value: unknown):
  | { status: "missing" | "invalid"; payable: null; roundOff: null }
  | { status: "ready"; payable: number; roundOff: number };

export function purchaseLineAmounts(quantity: number, rate: number, percent?: number): {
  discountAmount: number;
  amount: number;
};

export type PurchaseUnits = {
  baseUnit: string;
  purchaseUnit: string;
  conversionFactor: number;
  inventoryQuantity: number;
};

export function purchaseUnits(quantity: number, options?: {
  baseUnit?: string; purchaseUnit?: string; conversionFactor?: number | string;
}): PurchaseUnits | null;

export type PurchaseCharge = {
  name: string;
  amount: number;
  taxTreatment: "taxable" | "non_taxable";
  gstRate: number;
};

export function purchaseTotals(
  items: { quantity: number; rate: number; discountPercent?: number; gstRate: number }[],
  charges: PurchaseCharge[],
  taxMode?: "intra" | "inter",
  roundOff?: number,
): {
  itemSubtotal: number; taxableCharges: number; nonTaxableCharges: number; taxableAmount: number;
  cgst: number; sgst: number; igst: number; totalTax: number;
  beforeRoundOff: number; grandTotal: number;
};
