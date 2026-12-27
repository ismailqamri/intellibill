const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const uri = process.env.PROCUREMENT_TEST_MONGODB_URI;
test('isolated MongoDB/HTTP demand history: quantities, owner isolation, gaps, invalid records and aggregation caps', { skip: !uri }, async () => {
    assert.equal(uri, 'mongodb://127.0.0.1:27141/intellibill_procurement_test');
    const Product = require('../models/Product'), Invoice = require('../models/Invoice'), User = require('../models/User');
    const { createDemandHistoryService } = require('../procurement/demandHistoryService');
    const { parseHistoryQuery } = require('../procurement/validation');
    const { createProcurementRouter } = require('../procurement/routes');
    const NOW = new Date('2026-11-29T08:00:00Z');
    const jwtBefore = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'PROCUREMENT_INTEGRATION_FIXTURE_ONLY';
    let server;
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    try {
        await mongoose.connection.dropDatabase();
        await Promise.all([Product, Invoice, User].map(Model => Model.init()));
        const owner = await User.create({ name: 'Owner', email: 'owner@example.invalid', password: 'FIXTURE_ONLY' }), other = await User.create({ name: 'Other', email: 'other@example.invalid', password: 'FIXTURE_ONLY' });
        const makeProduct = (name, user) => Product.create({ name, category: 'Test', price: 30, stock: 100, ...(user ? { user } : {}) });
        const p1 = await makeProduct('Same name', owner._id), p2 = await makeProduct('Same name', owner._id), foreign = await makeProduct('Foreign', other._id), legacy = await makeProduct('Ownerless'), empty = await makeProduct('No history', owner._id);
        let serial = 0;
        const row = (items, fields = {}) => ({ _id: new mongoose.Types.ObjectId(), invoiceNumber: `DEMAND-${++serial}`, user: owner._id, invoiceDate: new Date('2026-11-01T08:00:00Z'), status: 'ISSUED', paymentStatus: 'PAID', items, ...fields });
        const item = (product, quantity) => ({ product, quantity });
        const raw = [
            row([item(p1._id, 2), item(p1._id, 3), item(p2._id, 4)]),
            row([item(p1._id, 1.5)], { paymentStatus: 'PARTIAL' }),
            row([item(p1._id, 2)], { paymentStatus: 'PENDING', invoiceDate: new Date('2026-11-02T08:00:00Z') }),
            row([item(p1._id, 99)], { status: 'CANCELLED', invoiceDate: new Date('2026-11-02T08:00:00Z') }),
            row([item(p1._id, 50)], { cancelledAt: new Date('2026-11-03T09:00:00Z'), invoiceDate: new Date('2026-11-03T08:00:00Z') }),
            row([item(p1._id, 1)], { invoiceDate: new Date('2026-11-03T08:00:00Z') }),
            row(['7', -2, 0, null, NaN, Infinity].map(q => item(p1._id, q)), { invoiceDate: new Date('2026-11-03T08:00:00Z') }),
            row([item(p1._id, 1000)], { user: other._id }),
            row([item(p1._id, 1000)], { user: null }),
            row([item(foreign._id, 9), item(p2._id, 1)]),
            row([item(p1._id, 20)], { invoiceDate: new Date('2026-10-31T18:29:59Z') }),
            row([item(p1._id, .5)], { invoiceDate: new Date('2026-10-31T18:30:00Z') }),
            row([item(p1._id, 100)], { invoiceDate: new Date('2026-11-03T18:30:00Z') }),
            row([item(p1._id, 123)], { invoiceDate: '2026-11-01T08:00:00Z' }),
            row([item(p1._id, 123)], { invoiceDate: null }),
            row([item(String(p1._id), 123)]),
            row([item(p1._id, 123)], { invoiceDate: [new Date("2026-11-01T08:00:00Z")] }),
        ];
        delete raw[5].status;
        await Invoice.collection.insertMany(raw);
        const sourceBefore = JSON.stringify(await Invoice.collection.find({}).sort({ _id: 1 }).toArray());
        const service = createDemandHistoryService();
        const q = { from: '2026-11-01', to: '2026-11-03', productIds: [p1, p2, empty].map(p => String(p._id)).join(','), minObservedDays: '2' };
        const result = await service.getHistory(owner._id, parseHistoryQuery(q, undefined, NOW));
        assert.equal(result.source.matchedInvoiceCount, 9);
        assert.equal(result.source.matchedItemCount, 16);
        const first = result.products.find(p => p.productId === String(p1._id)), second = result.products.find(p => p.productId === String(p2._id)), none = result.products.find(p => p.productId === String(empty._id));
        assert.deepEqual(first.daily.map(d => d.quantitySold), [7, 2, 1]);
        assert.deepEqual(first.daily.map(d => d.observation), ['observed', 'observed', 'partial']);
        assert.equal(first.summary.knownQuantitySold, 10);
        assert.equal(first.summary.sourceInvoiceCount, 6);
        assert.equal(first.summary.invalidItemCount, 6);
        assert.equal(first.summary.excludedCancelledInvoiceCount, 2);
        assert.equal(first.summary.legacyStatusInvoiceCount, 1);
        assert.equal(first.summary.duplicateProductLineInvoiceCount, 2);
        assert.equal(first.summary.quantityComplete, false);
        assert.equal(first.dataQuality.historyAssessment, 'OBSERVED_HISTORY_THRESHOLD_MET');
        assert.deepEqual(second.daily.map(d => d.quantitySold), [5, null, null]);
        assert.equal(second.productName, first.productName);
        assert.notEqual(second.productId, first.productId);
        assert.equal(second.dataQuality.historyAssessment, 'INSUFFICIENT_HISTORY');
        assert.deepEqual(none.daily.map(d => d.quantitySold), [null, null, null]);
        for (const product of [foreign, legacy])
            await assert.rejects(() => service.getHistory(owner._id, parseHistoryQuery({ from: q.from, to: q.to }, String(product._id), NOW)), e => e.code === 'PRODUCT_NOT_FOUND');
        // Actual middleware and HTTP response, using only a disposable database and local HTTP.
        const express = require('express'), jwt = require('jsonwebtoken'), app = express();
        app.use('/api/procurement', createProcurementRouter({ now: () => NOW }));
        server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        const base = `http://127.0.0.1:${server.address().port}/api/procurement`;
        const header = id => ({ Authorization: `Bearer ${jwt.sign({ id: String(id) }, process.env.JWT_SECRET, { expiresIn: '5m' })}` });
        const url = `${base}/products/${p1._id}/demand-history?from=${q.from}&to=${q.to}&minObservedDays=2`;
        assert.equal((await fetch(url)).status, 401);
        assert.equal((await fetch(url, { headers: header(new mongoose.Types.ObjectId()) })).status, 401);
        assert.equal((await fetch(url, { headers: header(other._id) })).status, 404);
        const response = await fetch(url, { headers: header(owner._id) });
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(body.products[0].daily.map(d => d.quantitySold), [7, 2, 1]);
        assert.equal((await fetch(`${url}&user=${other._id}`, { headers: header(owner._id) })).status, 400);
        assert.equal(JSON.stringify(await Invoice.collection.find({}).sort({ _id: 1 }).toArray()), sourceBefore);
        assert.equal((await Product.findById(p1._id)).stock, 100);
        assert.equal((await Product.findById(p2._id)).stock, 100);
        // Source limit is database-enforced and must not produce a misleading partial series.
        const dense = await makeProduct('Dense history', owner._id);
        await Invoice.collection.insertMany(Array.from({ length: 20001 }, () => row([item(dense._id, 1)])));
        await assert.rejects(() => service.getHistory(owner._id, parseHistoryQuery({ from: q.from, to: q.to }, String(dense._id), NOW)), e => e.code === 'SOURCE_LIMIT_EXCEEDED');
        // Individually valid numbers whose daily sum is unsafe are explicitly flagged.
        const huge = await makeProduct('Unsafe sum', owner._id);
        await Invoice.collection.insertMany([row([item(huge._id, Number.MAX_SAFE_INTEGER)]), row([item(huge._id, 1)])]);
        const overflow = await service.getHistory(owner._id, parseHistoryQuery({ from: q.from, to: q.to }, String(huge._id), NOW));
        assert.equal(overflow.products[0].daily[0].quantitySold, null);
        assert.equal(overflow.products[0].summary.knownQuantitySold, null);
        assert.ok(overflow.products[0].dataQuality.flags.includes('QUANTITY_SUM_UNSAFE'));
    }
    finally {
        if (server) {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        if (jwtBefore === undefined)
            delete process.env.JWT_SECRET;
        else
            process.env.JWT_SECRET = jwtBefore;
    }
});
