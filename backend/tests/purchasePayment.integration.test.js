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
    app.use('/products', require('../routes/productRoutes'));
    app.use('/purchase-returns', require('../routes/purchaseReturnRoutes'));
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
    await t.test('purchase product creation is retry-safe with zero stock and preserves catalog matches', async () => {
      const create = (body, user = owner) => request('/products', { method: 'POST', body: JSON.stringify(body) }, user);
      const input = {
        purchaseEntry: true, name: 'Fixture Steel Washer', category: 'Hardware',
        unit: 'PCS', price: 250, gstRate: 18, reorderLevel: 5, hsnCode: '7318', stock: 90,
      };
      const responses = await Promise.all([create(input), create({ ...input, name: ' FIXTURE  STEEL, WASHER. ' })]);
      assert.deepEqual(responses.map(res => res.status).sort(), [200, 201]);
      const created = responses[0].body.product;
      assert.equal(responses[1].body.product._id, created._id);
      assert.equal(await Product.countDocuments({ _id: created._id }), 1);
      assert.equal(created.stock, 0);
      assert.equal(created.unit, 'PCS');
      assert.equal(created.price, 250);
      assert.equal((await create({ ...input, price: 999 })).status, 409);
      assert.equal((await Product.findById(created._id)).price, 250);

      const variant = await create({ ...input, name: 'Fixture Steel Washer 10 mm' });
      assert.equal(variant.status, 201);
      assert.notEqual(variant.body.product._id, created._id);

      const legacy = await Product.create({ name: 'Legacy fixture fitting', category: 'Test', price: 10, stock: 4 });
      const conflict = await create({ ...input, name: legacy.name });
      assert.equal(conflict.status, 409);
      assert.deepEqual(conflict.body.matches.map(match => match._id), [String(legacy._id)]);
      assert.equal((await Product.findById(legacy._id)).stock, 4);

      const differentOwner = await create(input, other);
      assert.equal(differentOwner.status, 201);
      assert.notEqual(differentOwner.body.product._id, created._id);

      const supplier = await Supplier.create({ name: 'Inline creation fixture', phone: '1234567890', user: owner });
      const purchase = await request('/purchases', { method: 'POST', body: JSON.stringify({
        supplier: supplier._id, billNumber: 'INLINE-CREATION-FIXTURE', purchaseDate: '2026-12-23',
        items: [{ product: created._id, productName: created.name, quantity: 4, rate: 75,
          discountPercent: 10, discountAmount: 30, gstRate: 18, amount: 270, hsnCode: '7318' }],
        taxableAmount: 270, cgst: 24.3, sgst: 24.3, totalTax: 48.6, grandTotal: 318.6,
        payments: [{ amount: 50, method: 'cash' }],
      }) });
      assert.equal(purchase.status, 201);
      const record = purchase.body.purchase;
      assert.equal(record.items[0].discountAmount, 30);
      assert.equal(record.items[0].gstRate, 18);
      assert.equal(record.items[0].rate, 75);
      assert.equal(record.grandTotal, 318.6);
      assert.equal(record.balanceAmount, 268.6);
      assert.equal((await Product.findById(created._id)).stock, 4);
      assert.equal((await Product.findById(created._id)).price, 250);
      const debits = await Ledger.find({ sourceId: record._id });
      assert.equal(debits.length, 1);
      assert.equal(debits[0].amount, 50);
      assert.equal((await create(input)).status, 200);
      assert.equal((await Product.findById(created._id)).stock, 4);
    });
    await t.test('manual bill save creates missing catalog products and applies each financial change once', async () => {
      const supplier = await Supplier.create({ name: 'Draft purchase fixture', phone: '1234567890', user: owner });
      const credit = await Credit.create({supplier: supplier._id, amount: 20, remainingAmount: 20});
      const stockBefore = (await Product.findById(product._id)).stock;
      const newLine = (name, quantity, amount, hsnCode = '4412') => ({
        newProduct: true, productName: name, quantity, rate: 50, discountPercent: 10,
        discountAmount: quantity * 5, gstRate: 18, amount, hsnCode,
      });
      const body = {
        supplier: String(supplier._id), billNumber: 'DRAFT-CREATE-1', purchaseDate: '2026-12-24',
        items: [
          { product: product._id, productName: product.name, quantity: 1, rate: 10, amount: 10, gstRate: 0 },
          newLine('Synthetic Draft Sheet', 2, 90, ''),
          newLine(' SYNTHETIC  Draft, SHEET. ', 1, 45),
          newLine('Synthetic Draft Sheet 12 mm', 1, 45),
        ],
        taxableAmount: 190, cgst: 16.2, sgst: 16.2, totalTax: 32.4, grandTotal: 222.4,
        payments: [{amount: 30, method: 'cash'}],
      };
      const submit = value => request('/purchases', {method: 'POST', body: JSON.stringify(value)});
      assert.equal(await Product.countDocuments({ name: /^Synthetic Draft Sheet/ }), 0);
      const results = await Promise.all([submit(body), submit(body)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 201]);
      const bill = results[0].body.purchase;
      assert.equal(bill._id, results[1].body.purchase._id);
      assert.equal(bill.items[1].product, bill.items[2].product);
      assert.notEqual(bill.items[1].product, bill.items[3].product);
      assert.equal(bill.items[2].discountAmount, 5);
      assert.equal(bill.items[2].hsnCode, '4412');
      assert.equal(bill.items[2].gstRate, 18);
      assert.equal(bill.grandTotal, 222.4);
      assert.equal(bill.creditUsed, 20);
      assert.equal(bill.balanceAmount, 172.4);
      const saved = await Product.findById(bill.items[1].product).lean();
      assert.deepEqual([saved.stock, saved.price, saved.category, saved.unit, saved.gstRate, saved.hsnCode, saved.reorderLevel],
        [3, undefined, undefined, undefined, 18, '4412', 10]);
      assert.equal((await Product.findById(product._id)).stock, stockBefore + 1);
      assert.equal((await Credit.findById(credit._id)).remainingAmount, 0);
      const ledger = await Ledger.find({ sourceId: bill._id }).lean();
      assert.deepEqual(ledger.map(entry => [entry.type, entry.amount]), [['DEBIT', 30]]);
      assert.equal((await submit(body)).status, 200);
      assert.equal((await submit({ ...body, notes: 'Different bill data' })).status, 409);
      assert.equal(await Purchase.countDocuments({ billNumber: body.billNumber }), 1);

      const sameName = newLine('Synthetic Parallel Sheet', 1, 45);
      const competingBills = await Promise.all(['PARALLEL-1', 'PARALLEL-2'].map(billNumber => submit({
        ...body, billNumber, items: [sameName], payments: [],
        taxableAmount: 45, cgst: 4.05, sgst: 4.05, totalTax: 8.1, grandTotal: 53.1,
      })));
      assert.deepEqual(competingBills.map(result => result.status), [201, 201]);
      assert.equal(competingBills[0].body.purchase.items[0].product, competingBills[1].body.purchase.items[0].product);
      assert.equal((await Product.findOne({name: sameName.productName})).stock, 2);

      const ambiguous = 'Synthetic Ambiguous Sheet';
      await Product.create([
        { user: owner, name: ambiguous, category: 'Fixture', price: 10 },
        { user: owner, name: ambiguous.toUpperCase(), category: 'Fixture', price: 20 },
      ]);
      assert.equal((await submit({...body, billNumber: 'CONFLICTING-PRODUCT', items: [newLine(ambiguous, 1, 45)], grandTotal: 53.1})).status, 409);
      assert.equal(await Product.countDocuments({ name: /^Synthetic Ambiguous Sheet$/i }), 2);
    });
    await t.test('a late stock failure rolls back the new product, purchase, payment ledger and supplier credit', async t => {
      const supplier = await Supplier.create({ name: 'Rollback purchase fixture', phone: '1234567890', user: owner });
      const credit = await Credit.create({ supplier: supplier._id, amount: 20, remainingAmount: 20 });
      const ledgerBefore = await Ledger.countDocuments();
      const body = {
        supplier: supplier._id, billNumber: 'DRAFT-ROLLBACK-1', purchaseDate: '2026-12-24',
        items: [{ newProduct: true, productName: 'Synthetic Rollback Sheet', quantity: 2, rate: 50, amount: 100 }],
        taxableAmount: 100, totalTax: 0, grandTotal: 100,
        payments: [{ amount: 10, method: 'cash' }],
      };
      const submit = () => request('/purchases', {method: 'POST', body: JSON.stringify(body)});
      const failure = t.mock.method(Product, 'updateOne', async () => { throw new Error('Isolated stock failure'); });
      assert.equal((await submit()).status, 500);
      assert.equal(await Purchase.countDocuments({ billNumber: body.billNumber }), 0);
      assert.equal(await Product.countDocuments({ name: body.items[0].productName }), 0);
      assert.equal(await Ledger.countDocuments(), ledgerBefore);
      assert.equal((await Credit.findById(credit._id)).remainingAmount, 20);
      failure.mock.restore();
      assert.equal((await submit()).status, 201);
      assert.equal((await Product.findOne({ name: body.items[0].productName })).stock, 2);
      assert.equal(await Ledger.countDocuments(), ledgerBefore + 1);
    });
    await t.test('reconciles supplier charges and round-off without changing GST, and stocks converted quantities exactly once', async () => {
      const supplier = await Supplier.create({ name: 'Conversion supplier fixture', phone: '1234567890', user: owner });
      const packet = await Product.create({ user: owner, name: 'Fixture packet', unit: 'PCS', stock: 10 });
      const handle = await Product.create({ user: owner, name: 'Fixture handle', unit: 'Nos', stock: 3 });
      const hinge = await Product.create({ user: owner, name: 'Fixture hinge', unit: 'Nos', stock: 1 });
      const body = {
        supplier: supplier._id, purchaseDate: '2026-12-25', billNumber: 'ROUND-CONVERSION-FIXTURE',
        taxableAmount: 999, totalTax: 0, cgst: 0, sgst: 0,
        supplierInvoiceTotal: 1970, grandTotal: 1970, roundOff: -0.04,
        items: [
          { product: handle._id, productName: handle.name, quantity: 4, purchaseUnit: 'Nos', rate: 488, discountPercent: 49, gstRate: 18 },
          { product: packet._id, productName: packet.name, quantity: 2, baseUnit: 'PCS', purchaseUnit: 'Packet', conversionFactor: 500, rate: 276, gstRate: 18 },
          { product: hinge._id, productName: hinge.name, quantity: 1, rate: 62, gstRate: 18 },
        ],
        additionalCharges: [{ name: 'Freight fixture', amount: 60, taxTreatment: 'taxable', gstRate: 18 }],
        payments: [{ amount: 100, method: 'bank' }],
      };
      const post = (path, data) => request(path, { method: 'POST', body: JSON.stringify(data) });
      assert.equal((await post('/purchases', { ...body, roundOff: 0 })).status, 400);
      const unconverted = { ...body, items: body.items.map((line, i) => i === 1 ? { ...line, conversionFactor: undefined } : line) };
      assert.equal((await post('/purchases', unconverted)).status, 400);
      assert.equal((await Product.findById(packet._id)).stock, 10);
      const pair = await Promise.all([post('/purchases', body), post('/purchases', body)]);
      assert.deepEqual(pair.map(result => result.status).sort(), [200, 201]);
      const bill = pair[0].body.purchase;
      assert.deepEqual([bill.taxableAmount, bill.cgst, bill.sgst, bill.totalTax, bill.beforeRoundOff, bill.roundOff, bill.grandTotal, bill.balanceAmount],
        [1669.52, 150.26, 150.26, 300.52, 1970.04, -0.04, 1970, 1870]);
      assert.deepEqual([bill.items[1].quantity, bill.items[1].purchaseUnit, bill.items[1].inventoryQuantity, bill.items[1].rate], [2, 'Packet', 1000, 276]);
      assert.equal(bill.additionalCharges[0].taxTreatment, 'taxable');
      assert.deepEqual(await Promise.all([handle, packet, hinge].map(async item => (await Product.findById(item._id)).stock)), [7, 1010, 2]);
      assert.equal(await Ledger.countDocuments({ sourceId: bill._id, amount: 100 }), 1);

      // Inventory configuration changes must never recalculate the saved movement or return.
      const updated = await request(`/products/${packet._id}`, {
        method: 'PUT', body: JSON.stringify({ unit: 'PCS', purchaseUnit: 'Packet', purchaseConversionFactor: 100 }),
      });
      assert.equal(updated.status, 200);
      const historical = (await request(`/purchases/${bill._id}`)).body.purchase;
      assert.equal(historical.items[1].inventoryQuantity, 1000);
      assert.equal(historical.roundOff, -0.04);
      const returned = await post('/purchase-returns', {
        purchaseId: bill._id, items: [{ productId: packet._id, quantity: 1 }],
      });
      assert.equal(returned.status, 201);
      assert.equal(returned.body.purchaseReturn.items[0].inventoryQuantity, 500);
      assert.equal((await Product.findById(packet._id)).stock, 510);
    });
    await t.test('derives all three signed adjustments from the payable and persists financial effects once', async () => {
      const supplier = await Supplier.create({ name: 'Payable verification fixture', phone: '1234567890', user: owner });
      const stockBefore = (await Product.findById(product._id)).stock;
      const post = body => request('/purchases', { method: 'POST', body: JSON.stringify(body) });
      const cases = [
        { before: 1970.04, payable: '1970.00', total: 1970, adjustment: -0.04, rate: 1669.52, gst: 18, tax: 300.52 },
        { before: 8577.42, payable: '8,577.00', total: 8577, adjustment: -0.42, rate: 8577.42, gst: 0, tax: 0 },
        { before: 1970.04, payable: '1971.00', total: 1971, adjustment: 0.96, rate: 1669.52, gst: 18, tax: 300.52 },
        { before: 10, payable: '0.00', total: 0, adjustment: -10, rate: 10, gst: 0, tax: 0 },
      ];
      let balance = 0;
      for (const [index, fixture] of cases.entries()) {
        const paid = fixture.total ? 100.01 : 0;
        const body = {
          supplier: supplier._id, billNumber: `PAYABLE-FIXTURE-${index}`, purchaseDate: '2026-12-25',
          items: [{ product: product._id, productName: product.name, quantity: 1, rate: fixture.rate, gstRate: fixture.gst }],
          supplierInvoiceTotal: fixture.payable,
          payments: paid ? [{ amount: paid, method: 'bank' }] : [],
        };
        if (index === 0) {
          for (const [bad, message] of [['', /printed on the supplier invoice/], [-1, /non-negative/], ['1970.001', /two decimal places/]]) {
            const rejection = await post({ ...body, supplierInvoiceTotal: bad });
            assert.equal(rejection.status, 400);
            assert.match(rejection.body.message, message);
          }
          const invalidPaid = await post({ ...body, payments: [{ amount: 0.001, method: 'bank' }] });
          assert.equal(invalidPaid.status, 400);
          assert.match(invalidPaid.body.message, /Paid amounts must have at most two decimal places/);
          assert.equal((await Product.findById(product._id)).stock, stockBefore);
        }
        const result = await post(body);
        assert.equal(result.status, 201);
        const id = result.body.purchase._id;
        const retry = await post(body);
        assert.equal(retry.status, 200);
        assert.equal(retry.body.purchase._id, id);
        const stored = (await request(`/purchases/${id}`)).body.purchase;
        const owed = Math.round((fixture.total - paid) * 100) / 100;
        assert.deepEqual([stored.beforeRoundOff, stored.supplierInvoiceTotal, stored.roundOff, stored.grandTotal,
          stored.totalTax, stored.paidAmount, stored.balanceAmount],
        [fixture.before, fixture.total, fixture.adjustment, fixture.total, fixture.tax, paid, owed]);
        const debits = await Ledger.find({ sourceId: id });
        assert.deepEqual(debits.map(entry => [entry.type, entry.amount]), paid ? [['DEBIT', paid]] : []);
        assert.equal((await Product.findById(product._id)).stock, stockBefore + index + 1);
        balance += owed;
      }
      const summary = (await request(`/suppliers/${supplier._id}/summary`)).body;
      assert.equal(summary.totalOutstanding, Math.round(balance * 100) / 100);
    });
    await t.test('OCR confirmation validates before writing, reconciles freight and retries once', async () => {
      const text = require('node:fs').readFileSync(require.resolve('./ocrReference.txt'), 'utf8');
      const scan = require('../services/ocrService').parseInvoiceText(text);
      const data = {
        supplier: { isNew: true, name: 'OCR synthetic supplier' },
        billNumber: 'OCR-FIXTURE', purchaseDate: '2026-07-18', items: scan.items,
        additionalCharges: scan.additionalCharges, taxableAmount: scan.subtotal,
        cgst: scan.cgst, sgst: scan.sgst, igst: 0, totalTax: 300.52, roundOff: scan.roundOff,
        grandTotal: scan.total, payments: [{ amount: 100, method: 'cash' }],
      };
      const confirm = body => request('/purchases/confirm-ocr', { method: 'POST', body: JSON.stringify(body) });
      for (const change of [{ rate: null }, { quantity: null }, { amount: 995.51 }, { discountPercent: 0 }]) {
        const result = await confirm({ ...data, items: [{ ...scan.items[0], ...change }, ...scan.items.slice(1)] });
        assert.equal(result.status, 400);
      }
      assert.equal((await confirm({ ...data, sgst: 150.25 })).status, 400);
      assert.equal(await Supplier.countDocuments({ name: data.supplier.name }), 0);
      assert.equal(await Product.countDocuments({ name: scan.items[0].name }), 0);
      const results = await Promise.all([confirm(data), confirm(data)]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 201], JSON.stringify(results));
      const saved = results[0].body.purchase;
      assert.equal(saved._id, results[1].body.purchase._id);
      assert.equal(await Supplier.countDocuments({ name: data.supplier.name }), 1);
      assert.deepEqual([saved.beforeRoundOff, saved.grandTotal, saved.balanceAmount], [1970.04, 1970, 1870]);
      assert.equal(saved.items[0].discountAmount, 956.48);
      assert.equal(await Ledger.countDocuments({ sourceId: saved._id }), 1);
      for (const item of scan.items) {
        const products = await Product.find({ name: item.name });
        assert.equal(products.length, 1);
        assert.deepEqual([products[0].unit, products[0].stock], [item.unit, item.quantity]);
      }
    });
  } finally {
    if (beforeSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = beforeSecret;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await mongoose.connection.dropDatabase(); await mongoose.disconnect();
  }
});
