const { reconcileManualPurchase } = require("../services/purchaseReconciliation");
const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const { fail } = require("../services/paymentValidation");
const { resolvePurchaseProducts, catalogScope, prepareProductIndexes } = require("../services/purchaseProductCreation");
const { legacyPurchaseScope } = require("../services/legacyPurchaseScope");
const Purchase = require("../models/Purchase");
const Product = require("../models/Product");
const Supplier = require("../models/Supplier");
const Ledger = require("../models/Ledger");
const SupplierCredit = require("../models/SupplierCredit");
const ocrService = require("../services/ocrService");
const { prepareOcrPurchase } = require("../services/ocrConfirmation");
const matchingService = require("../services/matchingService");

const { settledPurchases } = require("../services/purchaseSettlement");
const { recordPayment } = require("../services/purchasePaymentService");
const VALID_PAYMENT_METHODS = ["cash", "upi", "bank", "card", "cheque"];

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

// Validate Payment Details
const validatePayment = (payment) => {
  if (!payment || typeof payment !== "object") {
    return "Each payment must be a valid object";
  }

  const amount = Number(payment.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    return "Payment amount must be greater than zero";
  }

  if (!VALID_PAYMENT_METHODS.includes(payment.method)) {
    return `Payment method must be one of: ${VALID_PAYMENT_METHODS.join(
      ", "
    )}`;
  }

  if (
    payment.reference !== undefined &&
    payment.reference !== null &&
    typeof payment.reference !== "string"
  ) {
    return "Payment reference must be a string";
  }

  return null;
};

// ======================================================
// GET ALL PURCHASES
// ======================================================

exports.getPurchases = async (req, res) => {
  try {
    const query = legacyPurchaseScope(req.user.id);
    const purchases = await settledPurchases(await Purchase.find(query)
      .populate({ path: "supplier", match: legacyPurchaseScope(req.user.id) })
      .sort({ createdAt: -1 }).lean());

    res.status(200).json({
      success: true,
      count: purchases.length,
      purchases,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ======================================================
// GET SINGLE PURCHASE
// ======================================================

exports.getPurchaseById = async (req, res) => {
  try {
    const purchase = await Purchase.findOne({ _id: req.params.id, ...legacyPurchaseScope(req.user.id) })
      .populate({ path: "supplier", match: legacyPurchaseScope(req.user.id) }).lean();

    if (!purchase) {
      return res.status(404).json({
        success: false,
        message: "Purchase not found",
      });
    }

    res.status(200).json({
      success: true,
      purchase: (await settledPurchases([purchase]))[0],
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ======================================================
// ADD PAYMENT TO PURCHASE
// ======================================================

exports.addPayment = async (req, res) => {
  try {
    const result = await recordPayment(req.user.id, req.params.id, req.body);
    res.status(200).json({ success: true, message: result.duplicate ? "Payment already recorded" : "Payment added successfully", ...result });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Payment could not be recorded. Retry with the same request ID." });
  }
};

// ======================================================
// CREATE PURCHASE
// ======================================================

let purchaseIndexesReady;
function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value, (_key, entry) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
      : entry
  )).digest("hex");
}

exports.createPurchase = (req, res) => savePurchase(req, res, false);

async function savePurchase(req, res, ocr) {
  try {
    const user = req.user?.id;
    if (!mongoose.isObjectIdOrHexString(user)) fail(401, "Not authorized.");
    const reviewed = ocr ? await prepareOcrPurchase(user, req.body) : null;
    const {
      supplier,
      billNumber,
      purchaseDate,
      items,
      payments = [],
      dueDate,
      notes,
      billFileUrl = "",
      billOriginalName = "",
    } = reviewed?.body ?? req.body;

    // --------------------------------------------------
    // BASIC VALIDATION
    // --------------------------------------------------

    if (!mongoose.isObjectIdOrHexString(supplier)) {
      return res.status(400).json({
        success: false,
        message: "Supplier is required",
      });
    }

    if (typeof billNumber !== "string" || !billNumber.trim()) {
      return res.status(400).json({
        success: false,
        message: "Bill number is required",
      });
    }

    if (typeof purchaseDate !== "string" || !Number.isFinite(Date.parse(purchaseDate))) {
      return res.status(400).json({
        success: false,
        message: "Purchase date is required",
      });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Purchase must contain at least one item",
      });
    }

    if (!Array.isArray(payments)) {
      return res.status(400).json({
        success: false,
        message: "Payments must be an array",
      });
    }

    // --------------------------------------------------
    // VALIDATE ITEMS
    // --------------------------------------------------

    for (const item of items) {
      if (!item || (item.newProduct === true ? !!item.product : !mongoose.isObjectIdOrHexString(item.product))) {
        fail(400, "Choose an inventory product or enter a new product name for every line.");
      }
      if (typeof item.productName !== "string" || !item.productName.trim() || item.productName.length > 250) {
        fail(400, "Enter a valid product name.");
      }
      if (item.hsnCode != null && (typeof item.hsnCode !== "string" || item.hsnCode.length > 100)) {
        fail(400, "Enter a valid HSN code.");
      }
      const gst = Number(item.gstRate ?? 0);
      if (!Number.isFinite(gst) || gst < 0 || gst > 100) fail(400, "Enter a valid GST rate.");

      const quantity = Number(item.quantity);
      const rate = Number(item.rate);

      if (!Number.isFinite(quantity) || quantity <= 0) {
        return res.status(400).json({
          success: false,
          message: `Invalid quantity for ${item.productName}`,
        });
      }

      if (!Number.isFinite(rate) || rate < 0) {
        return res.status(400).json({
          success: false,
          message: `Invalid purchase rate for ${item.productName}`,
        });
      }
    }

    // --------------------------------------------------
    // VALIDATE PAYMENTS
    // --------------------------------------------------

    for (const payment of payments) {
      const validationError = validatePayment(payment);

      if (validationError) {
        return res.status(400).json({
          success: false,
          message: validationError,
        });
      }
      const amount = Number(payment.amount);
      if (Math.abs(amount - roundMoney(amount)) > 0.000001) {
        fail(400, "Paid amounts must have at most two decimal places.");
      }
    }

    // --------------------------------------------------
    // CALCULATE PAID AMOUNT
    // --------------------------------------------------

    const paidAmount = roundMoney(payments.reduce(
      (sum, payment) => sum + Number(payment.amount),
      0
    ));

    const creationKey = fingerprint([
      String(supplier).toLowerCase(), new Date(purchaseDate).toISOString().slice(0, 10), billNumber.trim().toLowerCase(),
    ]);
    const creationDigest = fingerprint(req.body);
    const identity = { user, creationKey };

    purchaseIndexesReady ||= Purchase.createIndexes().catch(error => {
      purchaseIndexesReady = undefined;
      throw error;
    });
    await purchaseIndexesReady;
    if (items.some(item => item.newProduct)) await prepareProductIndexes();

    function existingResult(purchase) {
      if (purchase.creationDigest !== creationDigest) {
        fail(409, "This supplier bill has already been saved with different details.");
      }
      const { creationKey, creationDigest: digest, ...visible } = purchase;
      return { purchase: visible, creditUsed: purchase.creditUsed, reused: true };
    }

    async function save(session) {
      const existing = await Purchase.findOne(identity).select("+creationDigest +creationKey").session(session).lean();
      if (existing) return existingResult(existing);
      // Purchases saved by older OCR versions have no creation key.
      if (reviewed && await Purchase.exists({
        user, supplier, billNumber: billNumber.trim(), creationKey: { $exists: false },
        purchaseDate: new Date(purchaseDate),
      }).session(session)) fail(409, "This supplier bill is already in purchase history.");
      if (reviewed?.newSupplier) {
        await Supplier.updateOne({ _id: supplier, user },
          { $setOnInsert: reviewed.newSupplier }, { session, upsert: true, runValidators: true });
      }
      if (!await Supplier.exists({ _id: supplier, ...legacyPurchaseScope(user) }).session(session)) {
        fail(404, "Supplier not found.");
      }
      const invoice = reviewed?.invoice ?? reconcileManualPurchase(req.body, items);
      const purchaseTotal = invoice.grandTotal;
      if (paidAmount > purchaseTotal) {
        fail(400, `Initial payments cannot exceed the purchase total of ₹${purchaseTotal}`);
      }
      const linkedItems = await resolvePurchaseProducts(user, invoice.lines, session, reviewed?.catalog);

      let creditUsed = 0;
      let remainingPurchaseAmount = purchaseTotal - paidAmount;
      const credits = await SupplierCredit.find({
        supplier, remainingAmount: { $gt: 0 },
      }).sort({ createdAt: 1 }).session(session);
      for (const credit of credits) {
        if (remainingPurchaseAmount <= 0) break;
        const useAmount = Math.min(Number(credit.remainingAmount), remainingPurchaseAmount);
        credit.remainingAmount -= useAmount;
        await credit.save({ session });
        creditUsed += useAmount;
        remainingPurchaseAmount -= useAmount;
      }

      const totalPaidAmount = roundMoney(paidAmount + creditUsed);
      const balanceAmount = Math.max(0, roundMoney(purchaseTotal - totalPaidAmount));
      const paymentStatus = balanceAmount === 0 ? "PAID" : totalPaidAmount > 0 ? "PARTIAL" : "PENDING";

      const [purchase] = await Purchase.create([{
        ...identity,
        creationDigest,
        supplier,
        billNumber: billNumber.trim(),
        purchaseDate,
        items: linkedItems,
        additionalCharges: invoice.additionalCharges,
        taxableAmount: invoice.taxableAmount,
        cgst: invoice.cgst,
        sgst: invoice.sgst,
        igst: invoice.igst,
        totalTax: invoice.totalTax,
        taxMode: invoice.taxMode,
        beforeRoundOff: invoice.beforeRoundOff,
        supplierInvoiceTotal: invoice.supplierInvoiceTotal,
        roundOff: invoice.roundOff,
        grandTotal: purchaseTotal,
        payments,
        paidAmount: totalPaidAmount,
        creditUsed,
        balanceAmount,
        paymentStatus,
        dueDate,
        notes: notes || "",
        billFileUrl: billFileUrl || "",
        billOriginalName: billOriginalName || "",
      }], { session });

      if (payments.length) {
        await Ledger.create(payments.map(payment => ({
          user, type: "DEBIT", amount: Number(payment.amount), paymentMethod: payment.method,
          source: "Purchase Payment", sourceId: purchase._id, description: `Payment for Purchase ${billNumber}`,
        })), { session, ordered: true });
      }

      const quantities = new Map();
      for (const item of linkedItems) {
        const key = String(item.product);
        quantities.set(key, (quantities.get(key) || 0) + item.inventoryQuantity);
      }
      for (const [id, quantity] of quantities) {
        if (!Number.isFinite(quantity)) fail(400, "Purchase stock quantity is too large.");
        const result = await Product.updateOne({ _id: id, ...catalogScope(user) }, { $inc: { stock: quantity } }, { session });
        if (!result.matchedCount) fail(409, "An inventory product changed during purchase saving. Please retry.");
      }

      const { creationKey, creationDigest: digest, ...visible } = purchase.toObject();
      return { purchase: visible, creditUsed, reused: false };
    }

    const session = await mongoose.startSession();
    try {
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await session.withTransaction(() => save(session));
          break;
        } catch (error) {
          // Concurrent transactions may create the same bill or product first. Re-read in a fresh transaction.
          const keyCollision = error.code === 11000 && (error.keyPattern?.creationKey || error.keyPattern?.purchaseMatchKey || (reviewed?.newSupplier && error.keyPattern?._id));
          if (!keyCollision) throw error;
          if (attempt === 2) fail(409, "The inventory or bill changed during saving. Retry the same purchase.");
        }
      }
      return res.status(result.reused ? 200 : 201).json({
        success: true,
        message: result.reused ? "Purchase was already saved." : "Purchase created successfully",
        ...result,
      });
    } finally {
      await session.endSession();
    }
  } catch (error) {
    if (error.code === 20 || /Transaction numbers are only allowed|replica set/i.test(error.message)) {
      return res.status(503).json({ success: false, message: "Saving purchases requires a MongoDB replica set." });
    }
    if (!error.status) console.error("Create Purchase Error:", error.message);
    return res.status(error.status || 500).json({
      success: false, message: error.status ? error.message : "Could not save purchase. Retry the same supplier bill.",
    });
  }
};

// ======================================================
// SCAN PURCHASE BILL (OCR ONLY - NO DB MUTATION)
// ======================================================

exports.scanPurchaseBill = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please upload an invoice bill file (JPG, PNG, WEBP, or PDF)",
      });
    }

    const fileInfo = {
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
      url: `/uploads/bills/${req.file.filename}`,
    };

    // 1. Process invoice through OCR service
    const { rawText, normalized, confidence } = await ocrService.processInvoice(
      req.file.path,
      req.file.mimetype
    );

    // 2. Match supplier against logged-in user's suppliers
    const matchedSupplierResult = await matchingService.matchSupplier(
      normalized.supplier,
      req.user?.id
    );

    // 3. Match items against logged-in user's products
    const matchedItems = await matchingService.matchProducts(
      normalized.items,
      req.user?.id
    );

    return res.status(200).json({
      success: true,
      message: "Bill processed successfully for review",
      file: fileInfo,
      rawText,
      extracted: normalized,
      supplierMatch: matchedSupplierResult,
      matchedItems,
      confidence,
    });
  } catch (error) {
    console.error("OCR Scan Error:", error);
    return res.status(500).json({
      success: false,
      message:
        "Failed to scan and extract invoice information. Please ensure the file is clear or enter the bill manually.",
    });
  }
};

// ======================================================
// CONFIRM OCR PURCHASE (CREATES SUPPLIER/PRODUCTS & PURCHASE)
// ======================================================

exports.confirmOcrPurchase = (req, res) => savePurchase(req, res, true);
