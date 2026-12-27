const mongoose = require("mongoose");
const Product = require("../models/Product");
const { lineUnits } = require("./purchaseReconciliation");
const { fail } = require("./paymentValidation");

function productNameKey(value) {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[.,](?=\s|$)/gu, " ").replace(/\s+/gu, " ").trim();
}

const catalogScope = user => ({ $or: [{ user }, { user: { $exists: false } }] });
const fields = ["category", "price", "unit", "gstRate", "hsnCode", "reorderLevel", "supplier"];
let indexesReady;

function text(value, label, required = false) {
  if (value == null && !required) return "";
  if (typeof value !== "string" || (required && !value.trim()) || value.length > 250) {
    fail(400, `Enter a valid ${label}.`);
  }
  return value.trim();
}

function number(value, label, maximum = Infinity) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) {
    fail(400, `Enter a valid ${label}.`);
  }
  return value;
}

function matchedResult(matches, input, key, user) {
  const existing = matches[0];
  if (matches.length === 1 && existing.purchaseMatchKey === key && String(existing.user) === String(user)
      && fields.every(field => (existing[field] ?? "") === input[field])) {
    return { product: existing, reused: true };
  }
  return { matches: matches.map(product => {
    const { purchaseMatchKey, ...visible } = product;
    return visible;
  }) };
}

function prepareProductIndexes() {
  indexesReady ||= Product.createIndexes().catch(error => {
    indexesReady = undefined;
    throw error;
  });
  return indexesReady;
}

async function createPurchaseProduct(user, body) {
  if (!mongoose.isObjectIdOrHexString(user)) fail(401, "Not authorized.");
  const input = {
    user, stock: 0, name: text(body.name, "product name", true),
    category: text(body.category, "category", true),
    price: number(body.price, "selling price"),
    unit: text(body.unit, "stock unit"),
    gstRate: number(body.gstRate, "GST rate", 100),
    hsnCode: text(body.hsnCode, "HSN/SAC"),
    reorderLevel: number(body.reorderLevel, "reorder level"),
    supplier: text(body.supplier, "supplier name"),
  };
  const key = productNameKey(input.name);
  if (!key) fail(400, "Enter a product name.");

  // Existing catalog records are compared without changing their fields or ownership.
  const matches = (await Product.find(catalogScope(user)).select("+purchaseMatchKey").lean())
    .filter(product => productNameKey(product.name || "") === key);
  if (matches.length) return matchedResult(matches, input, key, user);

  await prepareProductIndexes();
  try {
    return { product: await Product.create({ ...input, purchaseMatchKey: key }), reused: false };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const winner = await Product.findOne({ user, purchaseMatchKey: key }).select("+purchaseMatchKey").lean();
    if (!winner) throw error;
    return matchedResult([winner], input, key, user);
  }
}



async function resolvePurchaseProducts(user, items, session, catalogDetails) {
  const ids = items.filter(item => item.product).map(item => item.product);
  const pending = new Map();
  for (const item of items.filter(item => !item.product)) {
    const key = productNameKey(item.productName);
    if (!key) fail(400, "Product name is required.");
    const hsnCode = (item.hsnCode || "").trim();
    const gstRate = Number(item.gstRate ?? 0);
    const first = pending.get(key);
    if (first && (first.gstRate !== gstRate || (first.hsnCode && hsnCode && first.hsnCode !== hsnCode))) {
      fail(409, `New product "${item.productName}" has conflicting GST or HSN values. Review those lines or distinguish the product names.`);
    }
    const baseUnit = typeof item.baseUnit === "string" ? item.baseUnit.trim() : "";
    if (first?.baseUnit && baseUnit && first.baseUnit.toLowerCase() !== baseUnit.toLowerCase()) {
      fail(409, `New product "${item.productName}" has conflicting inventory units.`);
    }
    if (!first) pending.set(key, { name: item.productName.trim(), gstRate, hsnCode, baseUnit });
    else {
      if (hsnCode) first.hsnCode = hsnCode;
      if (baseUnit) first.baseUnit = baseUnit;
    }
  }

  const pool = await Product.find(pending.size ? catalogScope(user) : { ...catalogScope(user), _id: { $in: ids } })
    .select("name gstRate hsnCode unit stock").session(session).lean();
  const byId = new Map(pool.map(product => [String(product._id), product]));
  for (const id of ids) {
    if (!byId.has(String(id))) fail(404, "A selected inventory product is no longer available.");
  }

  const byName = new Map();
  for (const product of pool) {
    const key = productNameKey(product.name || "");
    if (!pending.has(key)) continue;
    const matches = byName.get(key) || [];
    matches.push(product);
    byName.set(key, matches);
  }

  for (const [key, item] of pending) {
    const matches = byName.get(key) || [];
    if (matches.length > 1 || (matches.length === 1 && (
      (matches[0].gstRate != null && matches[0].gstRate !== item.gstRate)
      || (matches[0].hsnCode && item.hsnCode && matches[0].hsnCode.trim() !== item.hsnCode)
    ))) {
      fail(409, `Inventory has a conflicting match for "${item.name}". Refresh the catalog and select the intended product.`);
    }
    if (matches.length) item.product = matches[0];
    else {
      [item.product] = await Product.create([{
        user, name: item.name, gstRate: item.gstRate, hsnCode: item.hsnCode,
        ...catalogDetails?.get(key),
        stock: 0, unit: item.baseUnit || undefined, purchaseMatchKey: key,
      }], { session });
    }
  }

  return items.map(({ newProduct, ...item }) => {
    const product = item.product ? byId.get(String(item.product)) : pending.get(productNameKey(item.productName)).product;
    return { ...item, ...lineUnits(item, product), product: product._id, productName: product.name };
  });
}

module.exports = { createPurchaseProduct, productNameKey, resolvePurchaseProducts, catalogScope, prepareProductIndexes };
