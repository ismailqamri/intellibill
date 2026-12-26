const { createHash } = require("node:crypto");
const mongoose = require("mongoose");
const Supplier = require("../models/Supplier");
const { normalizeGSTIN, normalizePhone, normalizeText } = require("../utils/fuzzyMatch");
const { legacyPurchaseScope } = require("./legacyPurchaseScope");
const { productNameKey } = require("./purchaseProductCreation");
const { reconcileManualPurchase } = require("./purchaseReconciliation");
const { fail } = require("./paymentValidation");
const { purchaseMoneyInput } = require("../../frontend/src/lib/purchaseMath.mjs");

async function supplierForReview(user, supplier) {
  if (!supplier?.isNew && (supplier?._id || typeof supplier === "string")) {
    const id = supplier._id || supplier;
    if (!mongoose.isObjectIdOrHexString(id)) fail(400, "Choose a supplier.");
    const linked = await Supplier.findOne({ _id: id, ...legacyPurchaseScope(user) }).select("name").lean();
    if (!linked) fail(404, "Supplier not found.");
    return { id, name: linked.name };
  }
  const name = String(supplier?.name || "").trim();
  const gstNumber = normalizeGSTIN(supplier?.gstin || supplier?.gstNumber || "");
  const phone = normalizePhone(supplier?.phone || "");
  const key = normalizeText(name);
  if (!key) fail(400, "Enter a supplier name.");
  const candidates = await Supplier.find(legacyPurchaseScope(user)).select("name gstNumber phone").lean();
  const matches = candidates.filter(row => normalizeText(row.name) === key ||
    (gstNumber && normalizeGSTIN(row.gstNumber) === gstNumber) ||
    (phone && normalizePhone(row.phone) === phone));
  if (matches.length > 1 || (matches.length && gstNumber && matches[0].gstNumber &&
      normalizeGSTIN(matches[0].gstNumber) !== gstNumber)) {
    fail(409, "Conflicting supplier details. Link the intended supplier before confirming.");
  }
  if (matches.length) return { id: String(matches[0]._id), name: matches[0].name };
  // Concurrent confirmations for this identity share a single transactional upsert.
  const id = createHash("sha256").update(JSON.stringify([user, gstNumber || key])).digest("hex").slice(0, 24);
  return { id, name, newSupplier: {
    user, name, gstNumber, phone: supplier.phone?.trim() || "N/A",
    address: supplier.address || "", email: supplier.email || "",
    whatsappNumber: supplier.whatsappNumber || "", creditDays: Number(supplier.creditDays) || 0,
    notes: supplier.notes || "Created via OCR scan",
  } };
}

async function prepareOcrPurchase(user, body) {
  if (!Array.isArray(body.items) || !body.items.length) fail(400, "Review the invoice items.");
  const items = body.items.map((item, index) => {
    const unit = String(item?.purchaseUnit || item?.unit || "").trim();
    const numeric = value => typeof value === "number" && Number.isFinite(value);
    if (!unit || !numeric(item.quantity) || item.quantity <= 0 || !numeric(item.rate) || item.rate < 0 ||
        !numeric(item.gstRate) || !numeric(item.discountPercent ?? 0) || purchaseMoneyInput(item.amount) == null) {
      fail(400, `Verify quantity, unit, rate, discount, GST and amount on line ${index + 1}.`);
    }
    return {
      product: item.product, productName: item.productName || item.name,
      newProduct: !item.product && item.isNew !== false,
      purchaseUnit: unit, baseUnit: item.product ? "" : unit,
      conversionFactor: item.conversionFactor, hsnCode: item.hsnCode,
      quantity: item.quantity, rate: item.rate, discountPercent: item.discountPercent,
      gstRate: item.gstRate,
    };
  });
  if (!Array.isArray(body.additionalCharges ?? []) ||
      body.additionalCharges?.some(charge => !Number.isFinite(charge?.gstRate))) {
    fail(400, "Verify additional charges and their GST rates.");
  }
  const invoice = reconcileManualPurchase(body, items);
  for (const [index, line] of invoice.lines.entries()) {
    if (line.amount !== purchaseMoneyInput(body.items[index].amount)) {
      fail(400, `Verify the discounted amount on line ${index + 1}.`);
    }
  }
  for (const key of ["taxableAmount", "totalTax", "cgst", "sgst", "igst", "grandTotal"]) {
    if (invoice[key] !== purchaseMoneyInput(body[key] ?? 0)) fail(400, "Verify invoice taxes and totals.");
  }
  const supplier = await supplierForReview(user, body.supplier);
  const catalog = new Map();
  items.forEach((item, index) => {
    if (!item.newProduct || typeof item.productName !== "string") return;
    const raw = body.items[index];
    catalog.set(productNameKey(item.productName), {
      category: raw.category?.trim() || "General",
      price: Number(raw.price) || Number(raw.mrp) || Math.round(item.rate * 125) / 100,
      reorderLevel: Number(raw.reorderLevel) || 10, supplier: supplier.name || "",
    });
  });
  return { invoice, catalog, newSupplier: supplier.newSupplier, body: { ...body, supplier: supplier.id, items } };
}

module.exports = { prepareOcrPurchase };
