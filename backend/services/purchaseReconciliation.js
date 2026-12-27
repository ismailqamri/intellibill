const { fail } = require("./paymentValidation");
const { purchaseMoneyInput, purchaseLineAmounts, purchaseTotals, purchaseUnits, reconcileSupplierPayable } =
  require("../../frontend/src/lib/purchaseMath.mjs");

function reconcileManualPurchase(body, items) {
  const charges = body.additionalCharges ?? [];
  if (!Array.isArray(charges)) fail(400, "Additional charges must be a list.");
  const additionalCharges = charges.map(charge => {
    const name = typeof charge?.name === "string" ? charge.name.trim() : "";
    const amount = purchaseMoneyInput(charge?.amount);
    const taxTreatment = charge?.taxTreatment ?? (Number(charge?.gstRate) > 0 ? "taxable" : "non_taxable");
    const gstRate = Number(charge?.gstRate ?? 0);
    if (!name || name.length > 250 || amount == null || amount <= 0 ||
        !["taxable", "non_taxable"].includes(taxTreatment) ||
        !Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100 ||
        (taxTreatment === "non_taxable" && gstRate !== 0)) {
      fail(400, "Enter a description, positive amount, and valid GST treatment for each charge.");
    }
    return { name, amount, taxTreatment, gstRate, hsnCode: charge.hsnCode || "", type: "charge" };
  });

  const lines = items.map(item => {
    const quantity = Number(item.quantity);
    const rate = Number(item.rate);
    const discountPercent = Number(item.discountPercent ?? 0);
    const gstRate = Number(item.gstRate ?? 0);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      fail(400, "Discount must be between 0% and 100%.");
    }
    const calculated = purchaseLineAmounts(quantity, rate, discountPercent);
    if (purchaseMoneyInput(calculated.amount) == null || purchaseMoneyInput(calculated.discountAmount) == null) {
      fail(400, "The purchase line amount is too large.");
    }
    return { ...item, quantity, rate, discountPercent, gstRate, ...calculated };
  });

  const taxMode = body.taxMode ?? (Number(body.igst) > 0 ? "inter" : "intra");
  if (!["intra", "inter"].includes(taxMode)) fail(400, "Choose a valid GST mode.");
  if (Object.hasOwn(body, "supplierInvoiceTotal")) {
    const totals = purchaseTotals(lines, additionalCharges, taxMode);
    const result = reconcileSupplierPayable(totals.beforeRoundOff, body.supplierInvoiceTotal);
    if (result.status === "missing") fail(400, "Enter the final payable amount printed on the supplier invoice.");
    if (result.status !== "ready") fail(400, "Enter a non-negative supplier payable with at most two decimal places.");
    if (body.roundOff != null && purchaseMoneyInput(body.roundOff) !== result.roundOff) {
      fail(400, "The round-off adjustment does not match the supplier payable amount.");
    }
    return {
      ...totals, lines, additionalCharges, taxMode,
      roundOff: result.roundOff, supplierInvoiceTotal: result.payable, grandTotal: result.payable,
    };
  }

  // Older manual clients provide a round-off and grand total instead of a separate payable field.
  const roundOff = purchaseMoneyInput(body.roundOff ?? 0);
  if (roundOff == null) fail(400, "Round-off must have at most two decimal places.");
  const supplierInvoiceTotal = purchaseMoneyInput(body.grandTotal);
  const totals = purchaseTotals(lines, additionalCharges, taxMode, roundOff);
  if (supplierInvoiceTotal == null || supplierInvoiceTotal <= 0 || supplierInvoiceTotal !== totals.grandTotal) {
    fail(400, `The calculated payable amount (₹${totals.grandTotal.toFixed(2)}) does not match the supplier invoice total. Check the lines, charges, GST and round-off.`);
  }
  return { lines, additionalCharges, taxMode, roundOff, supplierInvoiceTotal, ...totals };
}

function lineUnits(item, product) {
  if ([item.baseUnit, item.purchaseUnit].some(value => value != null && typeof value !== "string")) {
    fail(400, "Purchase and inventory units must be text.");
  }
  const base = product.unit?.trim() || "";
  const requested = item.baseUnit?.trim() || "";
  if (requested && (!base || requested.toLowerCase() !== base.toLowerCase())) {
    fail(409, `Check the inventory unit for "${product.name}" in Inventory before saving this purchase.`);
  }
  const units = purchaseUnits(item.quantity, { ...item, baseUnit: base || requested });
  if (!units) fail(400, `Enter an explicit, valid conversion factor and units for "${product.name}".`);
  return units;
}

function validateProductConversion(changes, product) {
  if (!Object.hasOwn(changes, "purchaseUnit") && !Object.hasOwn(changes, "purchaseConversionFactor")) return;
  const unit = typeof changes.purchaseUnit === "string" ? changes.purchaseUnit.trim() : "";
  const factor = changes.purchaseConversionFactor;
  if (!unit && (factor == null || factor === "")) {
    delete changes.purchaseUnit;
    delete changes.purchaseConversionFactor;
    if (product) changes.$unset = { ...changes.$unset, purchaseUnit: 1, purchaseConversionFactor: 1 };
    return;
  }
  const base = typeof changes.unit === "string" ? changes.unit.trim() : product?.unit || "";
  if (!unit || !base || factor == null || factor === "" ||
      !purchaseUnits(1, { baseUnit: base, purchaseUnit: unit, conversionFactor: factor })) {
    fail(400, "Set an inventory unit, purchase unit, and explicit valid conversion factor.");
  }
  if (product?.unit && product.stock > 0 && base.toLowerCase() !== product.unit.trim().toLowerCase()) {
    fail(400, "The inventory unit cannot be changed while this product has stock.");
  }
  changes.purchaseUnit = unit;
  changes.purchaseConversionFactor = Number(factor);
}

module.exports = { reconcileManualPurchase, lineUnits, validateProductConversion };
