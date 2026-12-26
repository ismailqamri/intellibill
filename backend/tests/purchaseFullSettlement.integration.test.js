const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { testMongoConfig } = require('./helpers/testMongoConfig');
// Always create a new isolated fixture database. No drops, resets, seeds or deletes.
test('full-and-final settlement: cash, adjustment, audit, duplicate prevention and legacy balances', async t => {
  const { uri, dbName } = testMongoConfig('settlement');
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false });
  const Supplier = require('../models/Supplier'), Purchase = require('../models/Purchase'), Ledger = require('../models/Ledger'), Product = require('../models/Product');
  const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'ISOLATED_SETTLEMENT_FIXTURE_ONLY';
  let server;
  try {
    for (const Model of [Purchase, Supplier, Ledger, Product, require('../models/PurchaseReturn'), require('../models/SupplierCredit')]) await Model.createCollection();
    const owner = new mongoose.Types.ObjectId(), foreign = new mongoose.Types.ObjectId();
    const product = await Product.create({ name: 'Settlement fixture', category: 'Test', price: 100, stock: 12, user: owner });
    let sequence = 0;
    async function fixture({ total = 4741.83, supplier, legacy = false, user = owner, paidAmount = 0 } = {}) {
      supplier ||= await Supplier.create({ name: 'Settlement supplier fixture', phone: '1234567890', ...(legacy ? {} : { user }) });
      const bill = await Purchase.create({ billNumber: `SETTLEMENT-${++sequence}`, supplier: supplier._id, grandTotal: total, taxableAmount: total, totalTax: 0, paidAmount, balanceAmount: total - paidAmount, payments: [], items: [{ product: product._id, productName: product.name, quantity: 1, rate: total, amount: total }], ...(legacy ? {} : { user }) });
      return { bill, supplier };
    }
    const app = express(); app.use(express.json()); app.use('/purchases', require('../routes/purchaseRoutes')); app.use('/suppliers', require('../routes/supplierRoutes')); app.use('/ledger', require('../routes/ledgerRoutes'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    async function request(path, body, user = owner) {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt.sign({ id: String(user) }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }
    let requestCount = 0;
    const payment = amount => ({ amount, method: 'bank', paidAt: '2026-12-23', reference: 'SETTLEMENT-FIXTURE', requestId: `settlement-fixture-request-${++requestCount}` });
    const full = (amount = 4700, expectedBalance = 4741.83) => ({ ...payment(amount), settlement: { confirmed: true, expectedBalance, reasonCategory: 'Supplier settlement discount', reason: 'Supplier agreed to full and final payment' } });
    const pay = (bill, body, user) => request(`/purchases/${bill._id}/payment`, body, user);
    await t.test('4741.83 outstanding → 4700 actual payment + 41.83 non-cash adjustment → zero, SETTLED', async () => {
      const { bill, supplier } = await fixture(); const supplierBefore = await Supplier.findById(supplier._id).lean();
      const result = await pay(bill, full()); assert.equal(result.status, 200);
      const saved = result.body.purchase;
      assert.equal(saved.grandTotal, 4741.83); assert.equal(saved.paidAmount, 4700); assert.equal(saved.settlementAdjustment, 41.83); assert.equal(saved.balanceAmount, 0); assert.equal(saved.paymentStatus, 'SETTLED');
      assert.equal(saved.payments.length, 1); assert.equal(saved.payments[0].amount, 4700);
      const audit = saved.settlementAdjustments[0];
      assert.equal(audit.originalBalance, 4741.83); assert.equal(audit.actualPayment, 4700); assert.equal(audit.adjustmentAmount, 41.83); assert.equal(audit.user, String(owner)); assert.equal(audit.date, '2026-12-23T00:00:00.000Z'); assert.ok(audit.confirmedAt); assert.match(audit.reason, /full and final/);
      assert.equal(result.body.supplierSummary.totalOutstanding, 0); assert.equal(result.body.supplierSummary.totalPaid, 4700); assert.equal(result.body.supplierSummary.totalSettlementAdjustments, 41.83);
      const entries = await Ledger.find({ sourceId: bill._id }).lean(); assert.equal(entries.length, 2);
      const cash = entries.find(e => e.type === 'DEBIT'), adjustment = entries.find(e => e.type === 'ADJUSTMENT');
      assert.equal(cash.amount, 4700); assert.equal(cash.paymentMethod, 'bank'); assert.equal(adjustment.amount, 41.83); assert.equal(adjustment.paymentMethod, 'non_cash'); assert.equal(String(cash.settlementId), audit._id); assert.equal(String(adjustment.settlementId), audit._id);
      assert.equal((await request('/ledger/summary')).body.balances.bank, -4700);
      assert.deepEqual(await Supplier.findById(supplier._id).lean(), supplierBefore); assert.equal((await Product.findById(product._id)).stock, 12);
    });
    await t.test('partial payment remains partial; later full-and-final settles only the remaining balance', async () => {
      const { bill } = await fixture();
      const partial = await pay(bill, payment(1000)); assert.equal(partial.status, 200); assert.equal(partial.body.purchase.paymentStatus, 'PARTIAL'); assert.equal(partial.body.purchase.balanceAmount, 3741.83);
      const result = await pay(bill, full(3700, 3741.83)); assert.equal(result.status, 200); assert.equal(result.body.purchase.paidAmount, 4700); assert.equal(result.body.purchase.settlementAdjustment, 41.83); assert.equal(result.body.purchase.balanceAmount, 0); assert.equal(result.body.purchase.paymentStatus, 'SETTLED');
      const ordinary = (await fixture()).bill; const withoutApproval = await pay(ordinary, payment(4700)); assert.equal(withoutApproval.body.purchase.paymentStatus, 'PARTIAL'); assert.equal(withoutApproval.body.purchase.balanceAmount, 41.83); assert.equal(withoutApproval.body.purchase.settlementAdjustments.length, 0);
    });
    await t.test('duplicate concurrent settlement submissions write one payment, one audit and two ledger rows', async () => {
      const { bill } = await fixture(); const data = full();
      const results = await Promise.all([pay(bill, data), pay(bill, data)]); assert.deepEqual(results.map(r => r.status), [200, 200]);
      assert.equal((await pay(bill, data)).body.duplicate, true);
      assert.equal((await pay(bill, { ...data, amount: 4699 })).status, 409);
      assert.equal((await pay(bill, { ...data, settlement: { ...data.settlement, reason: 'Different reason' } })).status, 409);
      const { settlement, ...plain } = data; assert.ok(settlement); assert.equal((await pay(bill, plain)).status, 409);
      const saved = await Purchase.findById(bill._id); assert.equal(saved.payments.length, 1); assert.equal(saved.settlementAdjustments.length, 1); assert.equal(await Ledger.countDocuments({ sourceId: bill._id }), 2);
    });
    await t.test('invalid amounts, missing approval/reasons and client-injected adjustments reject without writes', async () => {
      const { bill } = await fixture();
      for (const amount of [0, -1, 4741.84, 'NaN', true, 4700.001]) assert.equal((await pay(bill, full(amount))).status, 400);
      for (const patch of [{ confirmed: false }, { confirmed: 'true' }, { reasonCategory: '' }, { reasonCategory: 'Other approved adjustment', reason: '' }, { expectedBalance: -1 }, { adjustmentAmount: 4742 }, { adjustmentAmount: -1 }]) {
        const data = full(); assert.equal((await pay(bill, { ...data, settlement: { ...data.settlement, ...patch } })).status, 400);
      }
      const saved = await Purchase.findById(bill._id); assert.equal(saved.payments.length, 0); assert.equal(saved.settlementAdjustments.length, 0); assert.equal(saved.balanceAmount, 4741.83); assert.equal(await Ledger.countDocuments({ sourceId: bill._id }), 0);
    });
    await t.test('stale balance confirmation and concurrent different requests cannot over-settle a bill', async () => {
      const { bill } = await fixture(); await pay(bill, payment(10));
      assert.equal((await pay(bill, full())).status, 409);
      assert.equal((await Purchase.findById(bill._id)).settlementAdjustments.length, 0);
      const another = (await fixture()).bill;
      const results = await Promise.all([pay(another, full()), pay(another, full())]); assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
      assert.equal((await Purchase.findById(another._id)).settlementAdjustments.length, 1); assert.equal(await Ledger.countDocuments({ sourceId: another._id }), 2);
    });
    await t.test('ledger failure after the cash row rolls back both the payment and the settlement adjustment', async () => {
      const { bill } = await fixture(); const original = Ledger.create;
      Ledger.create = async function(entries, options) { await original.call(this, [entries[0]], options); throw new Error('Simulated second-row ledger failure'); };
      try { assert.equal((await pay(bill, full())).status, 500); } finally { Ledger.create = original; }
      const saved = await Purchase.findById(bill._id); assert.equal(saved.payments.length, 0); assert.equal(saved.settlementAdjustments.length, 0); assert.equal(saved.paidAmount, 0); assert.equal(saved.balanceAmount, 4741.83); assert.equal(await Ledger.countDocuments({ sourceId: bill._id }), 0);
    });
    await t.test('legacy ownerless suppliers and historical paid totals survive settlement; audit records the authenticated actor', async () => {
      const { bill, supplier } = await fixture({ legacy: true, paidAmount: 500 });
      const result = await pay(bill, full(4200, 4241.83)); assert.equal(result.status, 200); assert.equal(result.body.purchase.paidAmount, 4700); assert.equal(result.body.purchase.balanceAmount, 0); assert.equal(result.body.supplierSummary.totalOutstanding, 0);
      assert.equal(result.body.purchase.user, undefined); assert.equal(result.body.purchase.settlementAdjustments[0].user, String(owner)); assert.equal(result.body.purchase.settlementAdjustments[0].adjustmentAmount, 41.83);
      assert.equal((await Supplier.findById(supplier._id)).user, undefined);
      assert.equal((await Ledger.findOne({ sourceId: bill._id, type: 'DEBIT' })).amount, 4200);
    });
    await t.test('explicit foreign owners cannot settle or inspect the private settlement ledger', async () => {
      const { bill } = await fixture({ user: foreign }); assert.equal((await pay(bill, full())).status, 404);
      assert.equal((await pay(bill, full(), foreign)).status, 200);
      const entries = (await request('/ledger')).body.entries; assert.ok(!entries.some(entry => entry.sourceId === String(bill._id)));
    });
    await t.test('a zero-discount settlement creates no fictitious non-cash ledger amount', async () => {
      const { bill } = await fixture(); const result = await pay(bill, full(4741.83)); assert.equal(result.status, 200); assert.equal(result.body.purchase.paymentStatus, 'SETTLED'); assert.equal(result.body.purchase.settlementAdjustment, 0);
      assert.equal(await Ledger.countDocuments({ sourceId: bill._id }), 1);
    });
    await t.test('settling one bill leaves other bills for the same supplier outstanding', async () => {
      const { bill, supplier } = await fixture(); await fixture({ supplier, total: 500 });
      const result = await pay(bill, full()); assert.equal(result.body.supplierSummary.totalOutstanding, 500); assert.equal(result.body.supplierSummary.totalBills, 2); assert.equal(result.body.supplierSummary.totalSettlementAdjustments, 41.83);
      assert.equal((await request(`/suppliers/${supplier._id}/summary`)).body.totalOutstanding, 500);
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    await mongoose.disconnect();
  }
});
