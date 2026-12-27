const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { randomBytes } = require("node:crypto");
const { testMongoConfig } = require("./helpers/testMongoConfig");

test("expenses are owner-scoped, atomic and retry-safe", async t => {
  const { uri, dbName } = testMongoConfig("expense");
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });
  const Expense = require("../models/Expense");
  const Ledger = require("../models/Ledger");
  const secret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  const owner = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  let server;

  try {
    await Promise.all([Expense.init(), Ledger.init()]);
    const legacy = await Expense.create({
      title: "Unverified fixture", category: "Other", amount: 80, paymentMethod: "cash",
    });
    const legacyDebit = await Ledger.create({
      source: "EXPENSE", sourceId: legacy._id, type: "DEBIT", amount: 80, paymentMethod: "cash",
    });
    const beforeLegacy = await Expense.findById(legacy._id).lean();
    const beforeDebit = await Ledger.findById(legacyDebit._id).lean();

    const app = express();
    app.use(express.json());
    app.use("/expenses", require("../routes/expenseRoutes"));
    app.use("/ledger", require("../routes/ledgerRoutes"));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));

    async function request(path, payload, user = owner) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method: payload ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(user ? { Authorization: `Bearer ${jwt.sign({ id: String(user) }, process.env.JWT_SECRET)}` } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
      return { status: response.status, data: await response.json() };
    }

    const payload = {
      title: "Test fuel", category: "Fuel", amount: 25.75, paymentMethod: "upi",
      requestId: "expense-test-request-001", user: String(other), companyId: String(other),
    };

    await t.test("requires authentication and hides ownerless rows", async () => {
      assert.equal((await request("/expenses", undefined, null)).status, 401);
      assert.equal((await request("/expenses", payload, null)).status, 401);
      assert.deepEqual((await request("/expenses")).data.expenses, []);
      assert.deepEqual((await request("/expenses", undefined, other)).data.expenses, []);
    });

    await t.test("rejects invalid inputs without an expense or debit", async () => {
      for (const patch of [{ amount: 0 }, { amount: -1 }, { amount: true }, { amount: 1.234 },
        { category: "Invalid" }, { paymentMethod: "cheque" }, { title: " " }, { requestId: undefined }]) {
        assert.equal((await request("/expenses", { ...payload, ...patch })).status, 400);
      }
      assert.equal(await Expense.countDocuments(), 1);
      assert.equal(await Ledger.countDocuments(), 1);
    });

    await t.test("simultaneous retries commit one expense and one debit owned by the authenticated user", async () => {
      const responses = await Promise.all([request("/expenses", payload), request("/expenses", payload)]);
      assert.deepEqual(responses.map(res => res.status).sort(), [200, 201]);
      const [expense] = (await request("/expenses")).data.expenses;
      assert.equal(expense.user, String(owner));
      assert.equal(expense.companyId, undefined);
      assert.equal(responses[0].data.expense._id, responses[1].data.expense._id);
      assert.deepEqual((await request("/expenses", undefined, other)).data.expenses, []);
      const entries = await Ledger.find({ sourceId: expense._id }).lean();
      assert.equal(entries.length, 1);
      assert.equal(String(entries[0].user), String(owner));
      assert.equal(entries[0].type, "DEBIT");
      assert.equal(entries[0].amount, 25.75);
      assert.equal((await request("/expenses", { ...payload, amount: 50 })).status, 409);
      assert.equal((await request("/ledger/summary")).data.balances.upi, -25.75);
      assert.equal((await request("/ledger/summary", undefined, other)).data.balances.upi, 0);
      assert.equal((await request("/ledger/summary")).data.balances.cash, -80);
    });

    await t.test("a ledger failure rolls back the expense and leaves both legacy records untouched", async t => {
      t.mock.method(Ledger, "create", async () => { throw new Error("Isolated ledger failure"); });
      const result = await request("/expenses", { ...payload, requestId: "expense-test-request-002" });
      assert.equal(result.status, 500);
      assert.equal(await Expense.countDocuments(), 2);
      assert.equal(await Ledger.countDocuments(), 2);
      assert.deepEqual(await Expense.findById(legacy._id).lean(), beforeLegacy);
      assert.deepEqual(await Ledger.findById(legacyDebit._id).lean(), beforeDebit);
    });
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
    await mongoose.disconnect();
  }
});
