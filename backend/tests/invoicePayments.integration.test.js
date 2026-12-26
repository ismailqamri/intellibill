const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { testMongoConfig } = require('./helpers/testMongoConfig');
// Only NEW, uniquely named local fixture databases are written; never drop/reset/seed existing data.
test('customer payments and settlements: isolated HTTP, transactions, receivables, ledger and supplier separation', async t => {
  const { uri, dbName } = testMongoConfig('invoice');
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false });
  const Invoice = require('../models/Invoice'), Customer = require('../models/Customer'), Ledger = require('../models/Ledger'), Product = require('../models/Product'), Return = require('../models/SalesReturn'), Advance = require('../models/CustomerAdvance');
  const Purchase = require('../models/Purchase'), Supplier = require('../models/Supplier');
  const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'ISOLATED_CUSTOMER_RECEIPT_TEST_ONLY';
  let server;
  try {
    for (const Model of [Invoice, Customer, Ledger, Product, Return, Advance, Purchase, Supplier, require('../models/SupplierCredit'), require('../models/PurchaseReturn')]) await Model.createCollection();
    const owner = new mongoose.Types.ObjectId(), foreign = new mongoose.Types.ObjectId();
    const product = await Product.create({ name: 'Customer receipt fixture', category: 'Test', price: 100, stock: 12, user: owner });
    const supplier = await Supplier.create({ name: 'Unchanged supplier fixture', phone: '1111111111', user: owner });
    const purchase = await Purchase.create({ supplier: supplier._id, user: owner, billNumber: 'UNCHANGED-SUPPLIER', grandTotal: 100, taxableAmount: 100, totalTax: 0, balanceAmount: 100, items: [{ product: product._id, productName: product.name, quantity: 1, rate: 100, amount: 100 }] });
    const supplierSnapshot = JSON.stringify(await Purchase.findById(purchase._id).lean());
    let serial = 0;
    async function fixture({ total = 3487, customer, legacyCustomer = false, user = owner, advanceUsed = 0, walkIn = false, status = 'ISSUED' } = {}) {
      if (!walkIn) customer ||= await Customer.create({ name: 'Customer receipt test buyer', phone: '1234567890', ...(legacyCustomer ? {} : { user }) });
      const invoice = await Invoice.create({ user, status, invoiceNumber: `CUSTOMER-${++serial}`, ...(walkIn ? { customerName: 'Walk-in fixture' } : { customer: customer._id, customerName: customer.name }), grandTotal: total, taxableAmount: total - 87, cgst: 43.5, sgst: 43.5, totalTax: 87, paidAmount: advanceUsed, advanceUsed, balanceAmount: total - advanceUsed, payments: [], notes: 'ORIGINAL NOTES', items: [{ product: product._id, productName: product.name, quantity: 1, rate: total, amount: total, gstRate: 18, hsnCode: 'TEST' }] });
      return { invoice, customer };
    }
    const app = express(); app.use(express.json()); app.use('/invoices', require('../routes/invoiceRoutes')); app.use('/customers', require('../routes/customerRoutes')); app.use('/ledger', require('../routes/ledgerRoutes')); app.use('/dashboard', require('../routes/dashboardRoutes')); app.use('/products', require('../routes/productRoutes'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    async function request(path, body, user = owner) {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(user ? { Authorization: `Bearer ${jwt.sign({ id: String(user) }, process.env.JWT_SECRET)}` } : {}), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }
    let sequence = 0;
    const payment = (amount, method = 'cash') => ({ amount, method, paidAt: '2026-12-23', reference: 'CUSTOMER-RECEIPT-REF', requestId: `customer-receipt-request-${++sequence}` });
    const full = (amount = 3400, expectedBalance = 3487) => ({ ...payment(amount, 'bank'), settlement: { confirmed: true, expectedBalance, reasonCategory: 'Customer settlement discount', reason: 'Customer and business agreed full and final' } });
    const pay = (invoice, body, user) => request(`/invoices/${invoice._id}/payment`, body, user);
    await t.test('Pending → Partial → Partial → Paid; history, dates, cash/bank/UPI credits and invoice/GST/stock invariants', async () => {
      const { invoice, customer } = await fixture(); const before = await Invoice.findById(invoice._id).lean(); const customerBefore = await Customer.findById(customer._id).lean();
      for (const [amount, method, balance, status] of [[1000, 'cash', 2487, 'PARTIAL'], [1000, 'upi', 1487, 'PARTIAL'], [1487, 'bank', 0, 'PAID']]) {
        const result = await pay(invoice, payment(amount, method)); assert.equal(result.status, 200); assert.equal(result.body.invoice.balanceAmount, balance); assert.equal(result.body.invoice.paymentStatus, status); assert.equal(result.body.customerSummary.totalOutstanding, balance);
        const summary = (await request(`/customers/${customer._id}/summary`)).body; assert.equal(summary.totalOutstanding, balance); assert.equal(summary.summary.totalOutstanding, balance);
      }
      const after = await Invoice.findById(invoice._id).lean(); assert.equal(after.payments.length, 3); assert.equal(after.payments[0].reference, 'CUSTOMER-RECEIPT-REF'); assert.equal(after.payments[0].paidAt.toISOString(), '2026-12-23T00:00:00.000Z'); assert.equal(after.payments[0].user.toString(), owner.toString());
      for (const key of ['grandTotal', 'taxableAmount', 'cgst', 'sgst', 'totalTax', 'items', 'notes', 'customer', 'invoiceNumber', 'user']) assert.equal(JSON.stringify(after[key]), JSON.stringify(before[key]), key);
      assert.deepEqual(await Customer.findById(customer._id).lean(), customerBefore); assert.equal((await Product.findById(product._id)).stock, 12);
      const entries = await Ledger.find({ sourceId: invoice._id }); assert.equal(entries.length, 3); assert.ok(entries.every(e => e.type === 'CREDIT' && e.source === 'Invoice Payment')); assert.equal(entries.reduce((s, e) => s + e.amount, 0), 3487);
      const balances = (await request('/ledger/summary')).body.balances; assert.equal(balances.cash, 1000); assert.equal(balances.upi, 1000); assert.equal(balances.bank, 1487);
    });
    await t.test('3487 → 3400 actual receipt + 87 separate adjustment → zero receivable and SETTLED', async () => {
      const { invoice, customer } = await fixture({ legacyCustomer: true });
      const proposal = full();
      const result = await pay(invoice, { ...proposal, grandTotal: 1, paymentStatus: 'PAID', user: String(foreign), settlement: { ...proposal.settlement, user: String(foreign) } }); assert.equal(result.status, 200); const saved = result.body.invoice;
      assert.equal(saved.grandTotal, 3487); assert.equal(saved.paidAmount, 3400); assert.equal(saved.totalPaymentsReceived, 3400); assert.equal(saved.settlementAdjustment, 87); assert.equal(saved.balanceAmount, 0); assert.equal(saved.paymentStatus, 'SETTLED');
      const audit = saved.settlementAdjustments[0]; assert.equal(audit.originalBalance, 3487); assert.equal(audit.actualPayment, 3400); assert.equal(audit.adjustmentAmount, 87); assert.equal(audit.user, String(owner)); assert.equal(audit.date, '2026-12-23T00:00:00.000Z'); assert.ok(audit.confirmedAt); assert.match(audit.reason, /full and final/);
      assert.equal(result.body.customerSummary.totalOutstanding, 0); assert.equal(result.body.customerSummary.totalSettlementAdjustments, 87);
      const rows = await Ledger.find({ sourceId: invoice._id }); assert.equal(rows.length, 2); const credit = rows.find(e => e.type === 'CREDIT'), adjustment = rows.find(e => e.type === 'ADJUSTMENT'); assert.equal(credit.amount, 3400); assert.equal(adjustment.amount, 87); assert.equal(adjustment.source, 'Customer Settlement Adjustment'); assert.equal(adjustment.paymentMethod, 'non_cash'); assert.equal(String(credit.settlementId), audit._id);
      assert.equal((await request(`/customers/${customer._id}/summary`)).body.summary.totalPaid, 3400);
      assert.equal((await request('/ledger/summary')).body.balances.bank, 4887); // 1487 normal receipt + 3400, never +87.
    });
    await t.test('partial receipt followed by negotiated settlement closes only the actual remaining balance', async () => {
      const { invoice } = await fixture(); await pay(invoice, payment(1000));
      const result = await pay(invoice, full(2400, 2487)); assert.equal(result.status, 200); assert.equal(result.body.invoice.paidAmount, 3400); assert.equal(result.body.invoice.settlementAdjustment, 87); assert.equal(result.body.invoice.balanceAmount, 0); assert.equal(result.body.invoice.paymentStatus, 'SETTLED');
      const plain = (await fixture()).invoice; const partial = await pay(plain, payment(3400)); assert.equal(partial.body.invoice.paymentStatus, 'PARTIAL'); assert.equal(partial.body.invoice.balanceAmount, 87); assert.equal(partial.body.invoice.settlementAdjustments.length, 0);
    });
    await t.test('full normal payment stays PAID and never creates a settlement or non-cash ledger row', async () => {
      const { invoice } = await fixture(); const result = await pay(invoice, payment(3487, 'card')); assert.equal(result.status, 200); assert.equal(result.body.invoice.paymentStatus, 'PAID'); assert.equal(result.body.invoice.settlementAdjustments.length, 0); assert.equal(await Ledger.countDocuments({ sourceId: invoice._id }), 1);
    });
    await t.test('concurrent duplicate normal receipts and settlements are idempotent; changed request payloads conflict', async () => {
      for (const negotiated of [false, true]) {
        const { invoice } = await fixture(); const body = negotiated ? full() : payment(1000);
        const results = await Promise.all([pay(invoice, body), pay(invoice, body)]); assert.deepEqual(results.map(r => r.status), [200, 200]); assert.equal((await pay(invoice, body)).body.duplicate, true);
        assert.equal((await pay(invoice, { ...body, amount: 999 })).status, 409);
        const saved = await Invoice.findById(invoice._id); assert.equal(saved.payments.length, 1); assert.equal(saved.settlementAdjustments.length, negotiated ? 1 : 0); assert.equal(await Ledger.countDocuments({ sourceId: invoice._id }), negotiated ? 2 : 1);
      }
    });
    await t.test('reject zero, negative, excessive and invalid receipts and unconfirmed/forged adjustments without writes', async () => {
      const { invoice } = await fixture();
      for (const amount of [0, -1, 3488, 'NaN', true, 1.001]) assert.equal((await pay(invoice, payment(amount))).status, 400);
      for (const patch of [{ confirmed: false }, { confirmed: 'true' }, { reasonCategory: '' }, { expectedBalance: -1 }, { adjustmentAmount: 4000 }, { adjustmentAmount: -1 }, { reasonCategory: 'Other approved adjustment', reason: '' }]) { const body = full(); assert.equal((await pay(invoice, { ...body, settlement: { ...body.settlement, ...patch } })).status, 400); }
      assert.equal((await pay(invoice, { ...payment(1), paidAt: '2026-02-30' })).status, 400);
      const saved = await Invoice.findById(invoice._id); assert.equal(saved.payments.length, 0); assert.equal(saved.settlementAdjustments.length, 0); assert.equal(await Ledger.countDocuments({ sourceId: invoice._id }), 0);
    });
    await t.test('stale settlement confirmation and concurrent different receipts cannot overpay', async () => {
      const { invoice } = await fixture(); await pay(invoice, payment(10)); assert.equal((await pay(invoice, full())).status, 409); assert.equal((await Invoice.findById(invoice._id)).settlementAdjustments.length, 0);
      const another = (await fixture()).invoice; const results = await Promise.all([pay(another, payment(2000)), pay(another, payment(2000))]); assert.deepEqual(results.map(r => r.status).sort(), [200, 400]); assert.equal((await Invoice.findById(another._id)).paidAmount, 2000);
    });
    await t.test('a ledger failure after writing the receipt rolls back invoice payment, adjustment and all ledger entries', async () => {
      const { invoice } = await fixture(); const original = Ledger.create;
      Ledger.create = async function(entries, options) { await original.call(this, [entries[0]], options); throw new Error('ISOLATED LEDGER FAILURE'); };
      try { assert.equal((await pay(invoice, full())).status, 500); } finally { Ledger.create = original; }
      const saved = await Invoice.findById(invoice._id); assert.equal(saved.paidAmount, 0); assert.equal(saved.balanceAmount, 3487); assert.equal(saved.payments.length, 0); assert.equal(saved.settlementAdjustments.length, 0); assert.equal(await Ledger.countDocuments({ sourceId: invoice._id }), 0);
    });
    await t.test('strict invoice ownership, legacy customers and owner-scoped customer/ledger summaries are preserved', async () => {
      const { invoice, customer } = await fixture({ legacyCustomer: true }); const foreignInvoice = (await fixture({ customer, user: foreign })).invoice;
      assert.equal((await pay(foreignInvoice, full())).status, 404); assert.equal((await request(`/invoices/${foreignInvoice._id}`)).status, 404); assert.equal((await pay(invoice, payment(1), null)).status, 401);
      await pay(foreignInvoice, full(), foreign);
      const summary = (await request(`/customers/${customer._id}/summary`)).body.summary; assert.equal(summary.totalInvoices, 1); assert.equal(summary.totalPaid, 0); assert.equal(summary.totalOutstanding, 3487);
      // Old ownerless invoice ledger rows must also resolve their invoice owner.
      await Ledger.create({ source: 'Invoice Payment', sourceId: foreignInvoice._id, type: 'CREDIT', paymentMethod: 'cash', amount: 1 });
      assert.ok(!(await request('/ledger')).body.entries.some(e => e.sourceId === String(foreignInvoice._id)));
      const privateCustomer = await Customer.create({ name: 'Foreign customer', phone: '1234567890', user: foreign }); assert.equal((await request(`/customers/${privateCustomer._id}/summary`)).status, 404);
      const edit = await fetch(base + `/customers/${privateCustomer._id}`, { method: 'PUT', headers: { Authorization: `Bearer ${jwt.sign({ id: String(owner) }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: String(owner), name: 'Unauthorized change' }) });
      assert.equal(edit.status, 404); assert.equal((await Customer.findById(privateCustomer._id)).user.toString(), String(foreign));
      const cancelled = (await fixture({ status: 'CANCELLED' })).invoice; assert.equal((await pay(cancelled, payment(10))).status, 400);
    });
    await t.test('multiple invoices aggregate correctly; consumed advances and sales returns are applied once', async () => {
      const { invoice, customer } = await fixture({ advanceUsed: 500 }); const another = (await fixture({ customer, total: 1000 })).invoice;
      assert.equal((await request(`/customers/${customer._id}/summary`)).body.totalOutstanding, 3987);
      const result = await pay(invoice, full(2900, 2987)); assert.equal(result.status, 200); assert.equal(result.body.invoice.paidAmount, 3400); assert.equal(result.body.invoice.totalPaymentsReceived, 2900); assert.equal(result.body.customerSummary.totalOutstanding, 1000);
      await Return.create({ returnNumber: 'ISOLATED-SALES-RETURN', invoice: another._id, customer: customer._id, items: [], totalAmount: 100 });
      const remaining = await pay(another, payment(900, 'upi')); assert.equal(remaining.status, 200); assert.equal(remaining.body.invoice.balanceAmount, 0); assert.equal(remaining.body.customerSummary.totalOutstanding, 0);
    });
    await t.test('walk-in receipts work without a customer document; supplier records and payables remain untouched', async () => {
      const { invoice } = await fixture({ walkIn: true }); const result = await pay(invoice, payment(100)); assert.equal(result.status, 200); assert.equal(result.body.customerSummary, null);
      assert.equal(JSON.stringify(await Purchase.findById(purchase._id).lean()), supplierSnapshot); assert.equal((await Product.findById(product._id)).stock, 12);
      assert.equal(await Ledger.countDocuments({ sourceId: purchase._id }), 0);
    });
    await t.test('product inventory details persist and an invoice deducts only the quantity sold', async t => {
      const CompanySettings = require('../models/CompanySettings');
      await CompanySettings.createCollection();
      await CompanySettings.create({ companyName: 'Isolated Stock Test' });
      t.mock.method(require('../middleware/whatsappInvoiceDeliveryMiddleware'), 'initializeInvoiceDelivery', async () => {
        throw new Error('Delivery disabled for this isolated stock test');
      });

      const create = await request('/products', {
        name: 'Test Sheet', category: 'Custom category', stock: 40, unit: ' Sheets ',
        price: 1250, gstRate: 18, hsnCode: '4412',
      });
      assert.equal(create.status, 201);
      assert.equal(create.body.product.unit, 'Sheets');
      const id = create.body.product._id;
      const headers = {
        Authorization: `Bearer ${jwt.sign({ id: String(owner) }, process.env.JWT_SECRET)}`,
        'Content-Type': 'application/json',
      };
      const edit = await fetch(`${base}/products/${id}`, {
        method: 'PUT', headers, body: JSON.stringify({ unit: ' Sheet ' }),
      });
      assert.equal(edit.status, 200);
      assert.equal((await edit.json()).product.unit, 'Sheet');

      const legacyMissing = await Product.collection.insertOne({ name: 'Missing legacy stock', price: 30, user: owner });
      const legacyZero = await Product.collection.insertOne({ name: 'Recorded legacy zero', price: 30, stock: 0, user: owner });
      async function products() {
        const list = await request('/products');
        assert.equal(list.status, 200);
        return new Map(list.body.products.map(product => [product._id, product]));
      }
      const before = await products();
      const sheet = before.get(id);
      assert.deepEqual([sheet.category, sheet.stock, sheet.unit, sheet.price, sheet.hsnCode, sheet.gstRate],
        ['Custom category', 40, 'Sheet', 1250, '4412', 18]);
      assert.equal(before.get(String(legacyMissing.insertedId)).stockRecorded, false);
      const zero = before.get(String(legacyZero.insertedId));
      assert.equal(zero.stock, 0);
      assert.notEqual(zero.stockRecorded, false);
      assert.equal(zero.unit, undefined);

      const invoice = await request('/invoices', { walkInCustomer: { name: 'Test Buyer' }, items: [{ productId: id, quantity: 3 }] });
      assert.equal(invoice.status, 201);
      assert.equal(invoice.body.invoice.items[0].quantity, 3);
      assert.equal(invoice.body.invoice.items[0].hsnCode, '4412');
      assert.equal(invoice.body.invoice.items[0].gstRate, 18);
      assert.equal(invoice.body.invoice.grandTotal, 3750);
      assert.equal((await products()).get(id).stock, 37);
      assert.equal((await products()).get(id).stock, 37);
      assert.equal(await Invoice.countDocuments({ 'items.product': id }), 1);
    });
    await t.test('the dashboard invoice feed includes only owner balances and excludes settlement adjustments from receipts', async () => {
      const { invoice: pending, customer } = await fixture({ total: 100 });
      const { invoice: partial } = await fixture({ customer, total: 100 });
      const { invoice: paid } = await fixture({ customer, total: 100 });
      const { invoice: settled } = await fixture({ customer, total: 100 });
      const { invoice: foreignInvoice } = await fixture({ user: foreign, total: 100 });
      assert.equal((await pay(partial, payment(25))).status, 200);
      assert.equal((await pay(paid, payment(100))).status, 200);
      assert.equal((await pay(settled, full(90, 100))).status, 200);

      assert.equal((await request('/invoices', undefined, null)).status, 401);
      const history = await request('/invoices');
      assert.equal(history.status, 200);
      const rows = new Map(history.body.invoices.map(invoice => [invoice._id, invoice]));
      assert.ok(!rows.has(String(foreignInvoice._id)));
      const cases = [
        [pending, 'PENDING', 100, 0],
        [partial, 'PARTIAL', 75, 25],
        [paid, 'PAID', 0, 100],
        [settled, 'SETTLED', 0, 90],
      ];
      for (const [invoice, status, balance, receipts] of cases) {
        const row = rows.get(String(invoice._id));
        assert.equal(row.customer._id, String(customer._id));
        assert.equal(row.paymentStatus, status);
        assert.equal(row.balanceAmount, balance);
        assert.equal(row.totalPaymentsReceived, receipts);
      }
      assert.equal(rows.get(String(settled._id)).settlementAdjustment, 10);
    });
    await t.test('history and details share verified balances and preserve aggregate-only legacy payments', async () => {
      const { invoice } = await fixture({total: 500});
      const other = (await fixture({user: foreign})).invoice;
      async function check(status, balance) {
        const rows = (await request('/invoices')).body.invoices;
        assert.ok(!rows.some(row => row._id === String(other._id)));
        const saved = rows.find(row => row._id === String(invoice._id));
        const detail = (await request(`/invoices/${invoice._id}`)).body.invoice;
        for (const row of [saved, detail]) {
          assert.equal(row.paymentStatus, status);
          assert.equal(row.balanceAmount, balance);
          assert.equal(row.grandTotal, 500);
        }
      }
      await check('PENDING', 500);
      await Invoice.updateOne({_id: invoice._id}, {$set: {paidAmount: 100, paymentStatus: 'PAID'}});
      await check('PARTIAL', 400);
      const receipt = payment(150);
      assert.equal((await pay(invoice, receipt)).body.customerSummary.totalOutstanding, 250);
      assert.equal((await pay(invoice, receipt)).body.duplicate, true);
      await check('PARTIAL', 250);
      await pay(invoice, full(200, 250));
      await check('SETTLED', 0);
      assert.equal(await Ledger.countDocuments({sourceId: invoice._id, type: 'CREDIT'}), 2);
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    await mongoose.disconnect();
  }
});
