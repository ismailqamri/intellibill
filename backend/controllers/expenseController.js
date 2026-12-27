const mongoose = require("mongoose");
const Expense = require("../models/Expense");
const Ledger = require("../models/Ledger");
const { fail, positiveMoney } = require("../services/paymentValidation");

let indexesReady;
function prepareExpenseIndexes() {
  indexesReady ||= Expense.createIndexes().catch(error => {
    indexesReady = undefined;
    throw error;
  });
  return indexesReady;
}

function expenseOwner(req) {
  const owner = req.user?.id;
  if (!mongoose.isObjectIdOrHexString(owner)) fail(401, "Not authorized");
  return owner;
}

function expenseInput(body) {
  const { title, category, amount, paymentMethod, withdrawnBy, notes, requestId } = body || {};
  if (typeof title !== "string" || !title.trim()) fail(400, "Expense title is required.");
  if (!Expense.schema.path("category").enumValues.includes(category)) fail(400, "Choose a valid expense category.");
  if (!Expense.schema.path("paymentMethod").enumValues.includes(paymentMethod)) fail(400, "Choose a valid expense payment method.");
  if (withdrawnBy != null && typeof withdrawnBy !== "string") fail(400, "Withdrawn By must be text.");
  if (notes != null && typeof notes !== "string") fail(400, "Notes must be text.");
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) {
    fail(400, "An expense request ID is required.");
  }
  return {
    title: title.trim(), category, amount: positiveMoney(amount, "Expense amount"), paymentMethod,
    withdrawnBy: (withdrawnBy || "").trim(), notes: (notes || "").trim(), requestId,
  };
}

function sendExisting(res, existing, input) {
  if (!Object.entries(input).every(([key, value]) => existing[key] === value)) {
    fail(409, "This request ID is already linked to a different expense.");
  }
  return res.status(200).json({ success: true, expense: existing, duplicate: true });
}

exports.createExpense = async (req, res) => {
  try {
    const user = expenseOwner(req);
    const input = expenseInput(req.body);
    await prepareExpenseIndexes();
    const key = { user, requestId: input.requestId };
    const session = await mongoose.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const existing = await Expense.findOne(key).session(session).lean();
        if (existing) return { existing };

        const [expense] = await Expense.create([{ ...input, user }], { session });
        await Ledger.create([{
          user, type: "DEBIT", amount: expense.amount, paymentMethod: expense.paymentMethod,
          source: "Expense", sourceId: expense._id, description: expense.title,
        }], { session });
        return { expense };
      });

      if (result.existing) return sendExisting(res, result.existing, input);
      return res.status(201).json({ success: true, expense: result.expense });
    } catch (error) {
      if (error.code === 11000) {
        // A concurrent request may have committed the same expense first.
        const existing = await Expense.findOne(key).lean();
        if (existing) return sendExisting(res, existing, input);
      }
      if (error.code === 20 || /Transaction numbers are only allowed|replica set/i.test(error.message)) {
        fail(503, "Saving expenses requires a MongoDB replica set. No expense was recorded.");
      }
      throw error;
    } finally {
      await session.endSession();
    }
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false, message: error.status ? error.message : "Could not save expense. Retry with the same request.",
    });
  }
};

exports.getExpenses = async (req, res) => {
  try {
    const user = expenseOwner(req);
    const expenses = await Expense.find({ user }).sort({ createdAt: -1, _id: -1 }).lean();
    return res.set("Cache-Control", "no-store").json({ success: true, count: expenses.length, expenses });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false, message: error.status ? error.message : "Could not load expenses.",
    });
  }
};
