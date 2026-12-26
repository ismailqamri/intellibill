const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { testMongoConfig } = require('./helpers/testMongoConfig');
test('purchase payments: real MongoDB transactions, HTTP ownership, supplier synchronization and regression', async t => {
  const { uri, dbName } = testMongoConfig('purchase');
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });
  const Purchase = require('../models/Purchase'), Supplier = require('../models/Supplier'), Ledger = require('../models/Ledger'), Product = require('../models/Product'), Credit = require('../models/SupplierCredit'), Return = require('../models/PurchaseReturn');
  let server;
  const beforeSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'LOCAL_PURCHASE_PAYMENT_TEST_ONLY';
  try {
    await mongoose.connection.dropDatabase();
    await Promise.all([Purchase, Supplier, Ledger, Product, Credit, Return].map(m => m.init()));
    const owner = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
    const app = express(); app.use(express.json());
    app.use('/purchases', require('../routes/purchaseRoutes'));
    app.use('/suppliers', require('../routes/supplierRoutes'));
    app.use('/ledger', require('../routes/ledgerRoutes'));
    app.use('/dashboard', require('../routes/dashboardRoutes'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = id => ({ Authorization: `Bearer ${jwt.sign({ id: String(id) }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' });
    async function request(path, options = {}, user = owner) { const response = await fetch(base + path, { ...options, headers: user ? headers(user) : {} }); return { status: response.status, body: await response.json() }; }
    const product = await Product.create({ name: 'Payment stock fixture', category: 'Test', price: 100, stock: 9, user: owner });
    let sequence = 0;
    async function fixture(total = 100, supplier = null, user = owner, extra = {}) {
      supplier ||= await Supplier.create({ name: `Supplier ${++sequence}`, phone: '1234567890', user });
      const purchase = await Purchase.create({ user, supplier: supplier._id, billNumber: `BILL-${++sequence}`, items: [{ product: product._id, productName: product.name, quantity: 1, rate: total, amount: total }], grandTotal: total, taxableAmount: total, totalTax: 0, balanceAmount: total, ...extra });
      return { supplier, purchase };
    }
    let id = 0;
    const payload = (amount, method = 'cash') => ({ amount, method, paidAt: '2026-12-23', reference: 'TEST-REF', requestId: `purchase-test-request-${++id}` });
    const pay = (purchase, data, user = owner) => request(`/purchases/${purchase._id}/payment`, { method: 'POST', body: JSON.stringify(data) }, user);
    await t.test('Pending → Partial → Partial → Paid; retains dates, methods, references and every payment', async () => {
      const { purchase, supplier } = await fixture(118);
      assert.equal((await request(`/purchases/${purchase._id}`)).body.purchase.paymentStatus, 'PENDING');
      for (const [amount, method, status, balance] of [[18, 'upi', 'PARTIAL', 100], [40, 'bank', 'PARTIAL', 60], [60, 'cheque', 'PAID', 0]]) {
        const result = await pay(purchase, payload(amount, method));
        assert.equal(result.status, 200); assert.equal(result.body.purchase.paymentStatus, status); assert.equal(result.body.purchase.balanceAmount, balance); assert.equal(result.body.supplierSummary.totalOutstanding, balance);
        assert.equal((await request(`/suppliers/${supplier._id}/summary`)).body.totalOutstanding, balance);
      }
      const saved = await Purchase.findById(purchase._id);
      assert.equal(saved.payments.length, 3); assert.equal(saved.paidAmount, 118);
      assert.equal(saved.payments[2].paidAt.toISOString(), '2026-12-23T00:00:00.000Z'); assert.equal(saved.payments[2].reference, 'TEST-REF');
      const ledger = await Ledger.find({ sourceId: purchase._id }); assert.equal(ledger.length, 3); assert.equal(ledger.reduce((sum, p) => sum + p.amount, 0), 118);
      assert.equal(ledger[2].user.toString(), owner.toString()); assert.equal(ledger[2].paymentDate.toISOString(), '2026-12-23T00:00:00.000Z');
      assert.equal((await Product.findById(product._id)).stock, 9);
      const dashboard = await request('/dashboard');
      assert.equal(dashboard.status, 200); assert.equal(dashboard.body.dashboard.bankBalance, -100); assert.equal(dashboard.body.dashboard.upiBalance, -18);
      assert.equal((await request('/dashboard', {}, null)).status, 401);
    });
    await t.test('zero, negative, excessive and invalid precision payments leave bill and ledger unchanged', async () => {
      const { purchase } = await fixture();
      for (const amount of [0, -1, 101, 'NaN', 0.001]) assert.equal((await pay(purchase, payload(amount))).status, 400);
      assert.equal((await Purchase.findById(purchase._id)).payments.length, 0); assert.equal(await Ledger.countDocuments({ sourceId: purchase._id }), 0);
    });
    await t.test('idempotent duplicate retries and concurrent duplicate requests produce exactly one payment and debit', async () => {
      const { purchase } = await fixture(); const data = payload(25);
      const results = await Promise.all([pay(purchase, data), pay(purchase, data)]);
      assert.deepEqual(results.map(r => r.status), [200, 200]);
      assert.equal((await pay(purchase, data)).body.duplicate, true);
      assert.equal((await pay(purchase, { ...data, amount: 26 })).status, 409);
      assert.equal((await Purchase.findById(purchase._id)).payments.length, 1); assert.equal(await Ledger.countDocuments({ sourceId: purchase._id }), 1);
    });
    await t.test('concurrent different payments cannot overpay the same bill', async () => {
      const { purchase } = await fixture();
      const results = await Promise.all([pay(purchase, payload(60)), pay(purchase, payload(60))]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
      assert.equal((await Purchase.findById(purchase._id)).paidAmount, 60); assert.equal(await Ledger.countDocuments({ sourceId: purchase._id }), 1);
    });
    await t.test('failed ledger write rolls back bill payment and cached totals', async () => {
      const { purchase } = await fixture(); const original = Ledger.create;
      Ledger.create = async () => { throw new Error('simulated ledger failure'); };
      try { assert.equal((await pay(purchase, payload(20))).status, 500); }
      finally { Ledger.create = original; }
      const saved = await Purchase.findById(purchase._id); assert.equal(saved.payments.length, 0); assert.equal(saved.paidAmount, 0); assert.equal(saved.balanceAmount, 100); assert.equal(await Ledger.countDocuments({ sourceId: purchase._id }), 0);
    });
    await t.test('supplier outstanding aggregates multiple bills and deducts consumed and unused credit once', async () => {
      const { supplier, purchase } = await fixture(100);
      await fixture(200, supplier, owner, { payments: [{ method: 'cash', amount: 50 }], paidAmount: 70, creditUsed: 20, balanceAmount: 130 });
      await Credit.create({ supplier: supplier._id, amount: 30, remainingAmount: 10 });
      assert.equal((await request(`/suppliers/${supplier._id}/summary`)).body.totalOutstanding, 220);
      const result = await pay(purchase, payload(40)); assert.equal(result.body.supplierSummary.totalOutstanding, 180);
      const summary = (await request(`/suppliers/${supplier._id}/summary`)).body;
      assert.equal(summary.totalBills, 2); assert.equal(summary.totalPaid, 110); assert.equal(summary.billOutstanding, 190); assert.equal(summary.remainingCredit, 10); assert.equal(summary.totalOutstanding, 180);
    });
    await t.test('purchase returns reduce payable; credit-note returns are not deducted a second time', async () => {
      const { supplier, purchase } = await fixture(100);
      await Return.create({ returnNumber: `RETURN-${++sequence}`, purchase: purchase._id, supplier: supplier._id, items: [], totalAmount: 30 });
      assert.equal((await request(`/purchases/${purchase._id}`)).body.purchase.balanceAmount, 70);
      assert.equal((await pay(purchase, payload(71))).status, 400);
      assert.equal((await pay(purchase, payload(70))).body.purchase.paymentStatus, 'PAID');
      const paidBill = (await fixture(100, supplier, owner, { payments: [{ method: 'cash', amount: 100 }], paidAmount: 100, balanceAmount: 0 })).purchase;
      const returned = await Return.create({ returnNumber: `RETURN-${++sequence}`, purchase: paidBill._id, supplier: supplier._id, items: [], totalAmount: 20 });
      await Credit.create({ supplier: supplier._id, amount: 20, remainingAmount: 20, reference: String(returned._id) });
      const summary = (await request(`/suppliers/${supplier._id}/summary`)).body;
      assert.equal(summary.billOutstanding, 0); assert.equal(summary.remainingCredit, 20); assert.equal(summary.totalOutstanding, 0);
    });
    await t.test('owner restrictions reject foreign and ownerless bills, suppliers, summaries and purchase debits', async () => {
      const { purchase, supplier } = await fixture(100, null, other);
      assert.equal((await request(`/purchases/${purchase._id}`)).status, 404);
      assert.equal((await pay(purchase, payload(10))).status, 404);
      assert.equal((await request(`/suppliers/${supplier._id}`)).status, 404);
      assert.equal((await request(`/suppliers/${supplier._id}/summary`)).status, 404);
      assert.equal((await request(`/suppliers/${supplier._id}`, { method: 'PUT', body: JSON.stringify({ name: 'Intruder' }) })).status, 404);
      assert.equal((await request(`/suppliers/${supplier._id}`, { method: 'DELETE' })).status, 404);
      assert.equal((await pay(purchase, payload(10), other)).status, 200);
      const foreignDebits = await Ledger.find({ sourceId: purchase._id });
      const entries = (await request('/ledger')).body.entries;
      assert.ok(!entries.some(e => foreignDebits.some(d => String(d._id) === e._id)));
      const ownedList = (await request('/purchases?user=' + other)).body.purchases;
      assert.ok(ownedList.every(p => p.user === String(owner)));
      const ownerless = (await fixture(100, supplier, undefined)).purchase; await Purchase.updateOne({ _id: ownerless._id }, { $unset: { user: 1 } });
      assert.equal((await pay(ownerless, payload(10))).status, 404);
      assert.equal((await request('/purchases', {}, null)).status, 401);
      assert.equal((await pay(purchase, payload(10), null)).status, 401);
    });
    await t.test('purchase creation still records initial payments and increases stock once', async () => {
      const supplier = await Supplier.create({ name: 'Creation fixture', phone: '1234567890', user: owner });
      const before = (await Product.findById(product._id)).stock;
      const result = await request('/purchases', { method: 'POST', body: JSON.stringify({ supplier: supplier._id, billNumber: `CREATION-${++sequence}`, purchaseDate: '2026-12-23', items: [{ product: product._id, productName: product.name, quantity: 2, rate: 50, amount: 100 }], taxableAmount: 100, totalTax: 0, grandTotal: 100, payments: [{ amount: 20, method: 'cash' }] }) });
      assert.equal(result.status, 201); assert.equal(result.body.purchase.paidAmount, 20); assert.equal((await Product.findById(product._id)).stock, before + 2);
      assert.equal((await pay(result.body.purchase, payload(30))).status, 200);
      assert.equal((await Product.findById(product._id)).stock, before + 2);
    });
  } finally {
    if (beforeSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = beforeSecret;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await mongoose.connection.dropDatabase(); await mongoose.disconnect();
  }
});
