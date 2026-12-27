const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { testMongoConfig } = require('./helpers/testMongoConfig');
// Creates NEW isolated fixtures only. Never drops, clears, deletes or seeds a database.
test('legacy supplier compatibility: distinct suppliers, fixture bills, payments, payables and owner restrictions', async t => {
  const { uri, dbName } = testMongoConfig('legacy');
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false });
  const Supplier = require('../models/Supplier'), Purchase = require('../models/Purchase'), Ledger = require('../models/Ledger'), Product = require('../models/Product');
  assert.equal(await Supplier.countDocuments({}), 0, 'Only run on a new, empty isolated fixture database');
  const owner = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
  const priorSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = randomBytes(32).toString('hex');
  let server;
  try {
    const suppliers = await Supplier.create([
      { name: 'Synthetic Supplier Alpha', phone: '1111111111' },
      { name: 'SYNTHETIC SUPPLIER ALPHA', phone: '2222222222' },
      { name: 'Synthetic Supplier Beta', phone: '3333333333' },
    ]);
    const immutableSuppliers = await Supplier.find().sort({ _id: 1 }).lean();
    const product = await Product.create({ name: 'Legacy regression fixture', category: 'Test', price: 100, stock: 12, user: owner });
    const bill = await Purchase.create({ user: owner, billNumber: 'TEST-BILL-001', supplier: suppliers[1]._id, grandTotal: 3713, paidAmount: 0, balanceAmount: 3713, taxableAmount: 3713, totalTax: 0, payments: [], items: [{ product: product._id, productName: product.name, quantity: 1, rate: 3713, amount: 3713 }] });
    const oldBill = await Purchase.create({ billNumber: 'TEST-BILL-002', supplier: suppliers[2]._id, grandTotal: 1575, paidAmount: 500, balanceAmount: 1075, taxableAmount: 1575, totalTax: 0, payments: [], items: [{ product: product._id, productName: product.name, quantity: 1, rate: 1575, amount: 1575 }] });
    // Create the collections used by transactional reads before starting payments.
    await require('../models/PurchaseReturn').createCollection();
    await require('../models/SupplierCredit').createCollection();
    await Ledger.createCollection();
    const app = express(); app.use(express.json());
    app.use('/suppliers', require('../routes/supplierRoutes'));
    app.use('/purchases', require('../routes/purchaseRoutes'));
    app.use('/ledger', require('../routes/ledgerRoutes'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    async function request(path, body, user = owner) {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt.sign({ id: String(user) }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }
    const payment = (amount, requestId) => ({ amount, method: 'upi', paidAt: '2026-12-23', reference: 'ISOLATED-FIXTURE', requestId });
    await t.test('all three distinct legacy supplier documents list with unchanged IDs; both owned and legacy purchases resolve supplier', async () => {
      const list = await request('/suppliers'); assert.equal(list.status, 200); assert.equal(list.body.suppliers.length, 3);
      assert.deepEqual(list.body.suppliers.map(s => s.name).sort(), ['Synthetic Supplier Alpha', 'SYNTHETIC SUPPLIER ALPHA', 'Synthetic Supplier Beta'].sort());
      const purchases = (await request('/purchases')).body.purchases; assert.equal(purchases.length, 2);
      const current = purchases.find(p => p.billNumber === 'TEST-BILL-001'); assert.equal(current.supplier._id, String(suppliers[1]._id));
      assert.equal((await request(`/purchases/${oldBill._id}`)).body.purchase.balanceAmount, 1075);
      assert.equal((await request(`/suppliers/${suppliers[1]._id}/summary`)).body.totalOutstanding, 3713);
    });
    await t.test('owned purchase with an ownerless supplier accepts partial and remaining payments without changing supplier documents or ownership', async () => {
      const firstPayload = payment(1000, 'legacy-incident-request-0001');
      const first = await request(`/purchases/${bill._id}/payment`, firstPayload);
      assert.equal(first.status, 200); assert.equal(first.body.purchase.paymentStatus, 'PARTIAL'); assert.equal(first.body.supplierSummary.totalOutstanding, 2713);
      const retry = await request(`/purchases/${bill._id}/payment`, firstPayload); assert.equal(retry.status, 200); assert.equal(retry.body.duplicate, true);
      const final = await request(`/purchases/${bill._id}/payment`, payment(2713, 'legacy-incident-request-0002'));
      assert.equal(final.status, 200); assert.equal(final.body.purchase.paymentStatus, 'PAID'); assert.equal(final.body.supplierSummary.totalOutstanding, 0);
      assert.equal((await request(`/suppliers/${suppliers[1]._id}/summary`)).body.totalOutstanding, 0);
      assert.equal((await Purchase.findById(bill._id)).payments.length, 2); assert.equal(await Ledger.countDocuments({ sourceId: bill._id }), 2);
      assert.deepEqual(await Supplier.find().sort({ _id: 1 }).lean(), immutableSuppliers);
      assert.equal((await Purchase.findById(bill._id)).supplier.toString(), suppliers[1]._id.toString());
      assert.equal((await Product.findById(product._id)).stock, 12);
    });
    await t.test('legacy purchase payment adds to the historical paid total exactly once', async () => {
      const data = payment(25, 'legacy-incident-request-0003');
      const result = await request(`/purchases/${oldBill._id}/payment`, data);
      assert.equal(result.status, 200); assert.equal(result.body.purchase.paidAmount, 525); assert.equal(result.body.purchase.balanceAmount, 1050);
      assert.equal((await request(`/suppliers/${suppliers[2]._id}/summary`)).body.totalOutstanding, 1050);
      const saved = await Purchase.findById(oldBill._id); assert.equal(saved.user, undefined); assert.equal(saved.payments.length, 1);
      assert.equal((await request(`/purchases/${oldBill._id}/payment`, data)).body.purchase.paidAmount, 525);
    });
    await t.test('explicit foreign user, userId, ownerId and conflicting claims remain restricted', async () => {
      const aliasFixtures = [
        { user: other }, { userId: other }, { ownerId: String(other) }, { user: owner, ownerId: String(other) },
      ];
      for (const claim of aliasFixtures) {
        const record = { _id: new mongoose.Types.ObjectId(), name: 'Foreign fixture', phone: '4444444444', ...claim };
        await Supplier.collection.insertOne(record);
        assert.equal((await request(`/suppliers/${record._id}`)).status, 404);
        assert.equal((await request(`/suppliers/${record._id}/summary`)).status, 404);
      }
      const ownAlias = { _id: new mongoose.Types.ObjectId(), name: 'Own alias fixture', phone: '5555555555', userId: String(owner) };
      await Supplier.collection.insertOne(ownAlias);
      assert.equal((await request(`/suppliers/${ownAlias._id}`)).status, 200);
      assert.equal((await request(`/purchases/${bill._id}`, undefined, other)).status, 404);
      assert.equal((await request(`/purchases/${bill._id}/payment`, payment(1, 'legacy-foreign-request-0001'), other)).status, 404);
      const list = (await request('/suppliers')).body.suppliers; assert.equal(list.length, 4); assert.ok(!list.some(s => s.name === 'Foreign fixture'));
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret;
    await mongoose.disconnect();
  }
});
