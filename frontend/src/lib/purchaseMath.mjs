const paise = value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
const rupees = value => value / 100;

export function purchaseMoneyInput(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  const cents = paise(number);
  return Number.isSafeInteger(cents) && Math.abs(number - rupees(cents)) < 0.000001 ? rupees(cents) : null;
}

export function reconcileSupplierPayable(beforeRoundOff, value) {
  const input = typeof value === "string" ? value.trim() : value;
  if (input == null || input === "") return { status: "missing", payable: null, roundOff: null };
  if (typeof input === "string" &&
      !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$|^\.\d{1,2}$/.test(input)) {
    return { status: "invalid", payable: null, roundOff: null };
  }
  const payable = purchaseMoneyInput(typeof input === "string" ? input.replaceAll(",", "") : input);
  const before = paise(beforeRoundOff);
  if (payable === null || payable < 0 || !Number.isSafeInteger(before) || before < 0) {
    return { status: "invalid", payable: null, roundOff: null };
  }
  return { status: "ready", payable, roundOff: rupees(paise(payable) - before) };
}

export function purchaseLineAmounts(quantity, rate, percent = 0) {
  const gross = paise(quantity * rate);
  const discount = Math.round((gross * percent) / 100);
  return { discountAmount: rupees(discount), amount: rupees(gross - discount) };
}

export function purchaseUnits(quantity, { baseUnit = "", purchaseUnit = "", conversionFactor } = {}) {
  const base = baseUnit.trim();
  const unit = purchaseUnit.trim() || base;
  const distinct = !!base && !!unit && base.toLowerCase() !== unit.toLowerCase();
  const explicit = conversionFactor != null && conversionFactor !== "";
  if (explicit && typeof conversionFactor !== "number" && typeof conversionFactor !== "string") return null;
  const factor = explicit ? Number(conversionFactor) : 1;
  if (!Number.isFinite(factor) || factor <= 0 || (distinct && !explicit) ||
      (factor !== 1 && !distinct) || base.length > 40 || unit.length > 40) return null;
  const inventoryQuantity = Number((quantity * factor).toPrecision(15));
  if (!Number.isFinite(inventoryQuantity) || inventoryQuantity <= 0 || inventoryQuantity > Number.MAX_SAFE_INTEGER) return null;
  return { baseUnit: base, purchaseUnit: unit, conversionFactor: factor, inventoryQuantity };
}

export function purchaseTotals(items, charges, taxMode = "intra", roundOff = 0) {
  const groups = new Map();
  const addTaxBase = (amount, gst) => groups.set(gst, (groups.get(gst) || 0) + amount);
  let itemSubtotal = 0, taxableCharges = 0, nonTaxableCharges = 0;
  for (const item of items) {
    const amount = paise(purchaseLineAmounts(item.quantity, item.rate, item.discountPercent).amount);
    itemSubtotal += amount;
    addTaxBase(amount, item.gstRate);
  }
  for (const charge of charges) {
    const amount = paise(charge.amount);
    if (charge.taxTreatment === "taxable") {
      taxableCharges += amount;
      addTaxBase(amount, charge.gstRate);
    } else nonTaxableCharges += amount;
  }

  let cgst = 0, sgst = 0, igst = 0;
  for (const [rate, amount] of groups) {
    if (taxMode === "inter") igst += Math.round(amount * rate / 100);
    else {
      const component = Math.round(amount * rate / 200);
      cgst += component;
      sgst += component;
    }
  }
  const taxableAmount = itemSubtotal + taxableCharges;
  const totalTax = cgst + sgst + igst;
  const beforeRoundOff = taxableAmount + nonTaxableCharges + totalTax;
  return {
    itemSubtotal: rupees(itemSubtotal), taxableCharges: rupees(taxableCharges),
    nonTaxableCharges: rupees(nonTaxableCharges), taxableAmount: rupees(taxableAmount),
    cgst: rupees(cgst), sgst: rupees(sgst), igst: rupees(igst), totalTax: rupees(totalTax),
    beforeRoundOff: rupees(beforeRoundOff), grandTotal: rupees(beforeRoundOff + paise(roundOff)),
  };
}
