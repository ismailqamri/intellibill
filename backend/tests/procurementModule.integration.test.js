const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { testMongoConfig } = require('./helpers/testMongoConfig');
test('complete procurement: isolated MongoDB, API persistence, ownership and lifecycle', async t => {
    const { uri, dbName } = testMongoConfig('procurement');
    const express = require('express'), jwt = require('jsonwebtoken');
    const User = require('../models/User'), Product = require('../models/Product'), Supplier = require('../models/Supplier'), Invoice = require('../models/Invoice');
    const { SupplierProductPolicy: Policy, ForecastRun: Run, ProcurementRecommendation: Recommendation } = require('../procurement/models');
    const { createProcurementRouter } = require('../procurement/routes');
    const { shiftDay } = require('../procurement/validation');
    let now = new Date('2026-11-30T08:00:00Z'), server, forecastRun, firstPolicy, recommendation;
    const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'ISOLATED_PROCUREMENT_MODULE_TEST_ONLY';
    await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });
    try {
        await mongoose.connection.dropDatabase();
        await Promise.all([User, Product, Supplier, Invoice, Policy, Run, Recommendation].map(Model => Model.init()));
        const owner = await User.create({ name: 'Owner', email: 'owner@example.invalid', password: 'FIXTURE' });
        const other = await User.create({ name: 'Other', email: 'other@example.invalid', password: 'FIXTURE' });
        const p = await Product.create({ name: 'Same name', category: 'Test', price: 20, stock: 1, user: owner._id });
        const sparse = await Product.create({ name: 'Sparse', category: 'Test', price: 20, stock: 2, user: owner._id });
        const foreign = await Product.create({ name: 'Same name', category: 'Test', price: 20, user: other._id });
        const ownerless = await Product.create({ name: 'Legacy', category: 'Test', price: 20 });
        const supplier = await Supplier.create({ name: 'Owned supplier', phone: 'TEST', creditDays: 99, user: owner._id });
        const second = await Supplier.create({ name: 'Second supplier', phone: 'TEST', user: owner._id });
        const foreignSupplier = await Supplier.create({ name: 'Foreign supplier', phone: 'TEST', user: other._id });
        await Invoice.collection.insertMany(Array.from({ length: 60 }, (_, i) => ({ user: owner._id, invoiceNumber: `P-MODULE-${i}`, status: 'ISSUED', paymentStatus: ['PAID', 'PARTIAL', 'PENDING'][i % 3], invoiceDate: new Date(`${shiftDay('2026-10-01', i)}T08:00:00Z`), items: [{ product: p._id, quantity: 2 }] })));
        const snapshot = async () => JSON.stringify(await Promise.all([Product, Invoice, Supplier].map(Model => Model.collection.find({}).sort({ _id: 1 }).toArray())));
        const before = await snapshot();
        const app = express(); app.use(express.json()); app.use('/api/procurement', createProcurementRouter({ now: () => now }));
        server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
        const base = `http://127.0.0.1:${server.address().port}/api/procurement`;
        const call = async (path, method = 'GET', body, user = owner._id) => {
            const response = await fetch(base + path, { method, headers: { ...(user ? { Authorization: `Bearer ${jwt.sign({ id: String(user) }, process.env.JWT_SECRET)}` } : {}), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
            return { status: response.status, body: await response.json() };
        };
        const policy = { product: String(p._id), supplier: String(supplier._id), leadTimeDays: 3, moq: 10, packSize: 6, safetyStock: 5, preferred: true, active: true };
        const generation = { productIds: [String(p._id), String(sparse._id)], from: '2026-10-01', to: '2026-11-29', horizon: 7, generationKey: 'integration-generation-001' };
        await t.test('all API families require authentication; deleted users rejected', async () => {
            for (const path of ['/forecasts', '/recommendations', '/supplier-policies', '/catalog?kind=products']) assert.equal((await call(path, 'GET', undefined, null)).status, 401);
            assert.equal((await call('/forecasts', 'GET', undefined, new mongoose.Types.ObjectId())).status, 401);
        });
        await t.test('catalog exact owner; names never establish relationships', async () => { const r = await call('/catalog?kind=products'); assert.equal(r.status, 200); assert.deepEqual(r.body.data.items.map(x => x._id).sort(), [String(p._id), String(sparse._id)].sort()); assert.equal((await call('/catalog?kind=products&user=abc')).status, 400); });
        await t.test('cross-owner product and supplier policies rejected; invalid inputs rejected', async () => {
            assert.equal((await call('/supplier-policies', 'POST', { ...policy, product: String(foreign._id) })).status, 404);
            assert.equal((await call('/supplier-policies', 'POST', { ...policy, product: String(ownerless._id) })).status, 404);
            assert.equal((await call('/supplier-policies', 'POST', { ...policy, supplier: String(foreignSupplier._id) })).status, 404);
            for (const input of [{ leadTimeDays: -1 }, { moq: -1 }, { packSize: 0 }, { user: String(other._id) }, { supplier: 'bad' }]) assert.equal((await call('/supplier-policies', 'POST', { ...policy, ...input })).status, 400);
        });
        await t.test('policy persistence, unique relationship and preferred supplier constraint', async () => {
            const r = await call('/supplier-policies', 'POST', policy); assert.equal(r.status, 201); firstPolicy = r.body.data;
            assert.equal(firstPolicy.leadTimeDays, 3); assert.notEqual(firstPolicy.leadTimeDays, supplier.creditDays);
            assert.equal((await call('/supplier-policies', 'POST', policy)).status, 409);
            assert.equal((await call('/supplier-policies', 'POST', { ...policy, supplier: String(second._id) })).status, 409);
            assert.equal((await call(`/supplier-policies/${firstPolicy._id}`, 'PUT', policy, other._id)).status, 404);
            assert.equal((await call(`/supplier-policies/${firstPolicy._id}`, 'DELETE', undefined, other._id)).status, 404);
        });
        await t.test('cross-owner forecasts and invalid ObjectIds rejected', async () => {
            assert.equal((await call('/forecasts/generate', 'POST', { ...generation, productIds: [String(foreign._id)] })).status, 404);
            assert.equal((await call('/forecasts/generate', 'POST', { ...generation, productIds: ['bad'] })).status, 400);
            assert.equal((await call('/forecasts/bad')).status, 400);
        });
        await t.test('forecast generated from Phase 1 source and persisted; sparse product insufficient', async () => {
            const r = await call('/forecasts/generate', 'POST', generation); assert.equal(r.status, 201, JSON.stringify(r.body)); forecastRun = r.body.data;
            assert.equal(forecastRun.results[0].method, 'SAME_WEEKDAY'); assert.equal(forecastRun.results[0].totalDemand, 14); assert.equal(forecastRun.results[0].backtest.mae, 0); assert.equal(forecastRun.results[1].status, 'INSUFFICIENT_DATA');
            assert.equal(await Run.countDocuments({ user: owner._id }), 1);
            assert.equal((await call(`/forecasts/${forecastRun._id}`, 'GET', undefined, other._id)).status, 404);
            assert.equal((await call('/forecasts', 'GET', undefined, other._id)).body.data.items.length, 0);
        });
        await t.test('generation idempotency and key/input conflicts', async () => {
            const r = await call('/forecasts/generate', 'POST', generation); assert.equal(r.body.data._id, forecastRun._id);
            assert.equal((await call('/forecasts/generate', 'POST', { ...generation, horizon: 14 })).status, 409);
        });
        await t.test('backtest endpoint and pagination contracts', async () => { const r = await call('/forecasts/backtest', 'POST', generation); assert.equal(r.status, 200); assert.equal(r.body.data.results[0].backtest.mae, 0); const listing = await call('/forecasts?limit=1'); assert.equal(listing.body.data.items.length, 1); assert.equal(listing.body.data.items[0].histories, undefined); assert.equal((await call('/forecasts?limit=99')).status, 400); });
        await t.test('recommendations include auditable calculation and missing policy is blocked', async () => {
            const r = await call('/recommendations/generate', 'POST', { forecastRunId: forecastRun._id, reviewPeriodDays: 7 }); assert.equal(r.status, 201, JSON.stringify(r.body));
            assert.equal(r.body.data.items.length, 2); recommendation = r.body.data.items.find(row => row.product === String(p._id));
            assert.equal(recommendation.calculation.targetStock, 25); assert.equal(recommendation.calculation.suggestedOrderQuantity, 24); assert.equal(recommendation.calculation.assumptions.outstandingInbound, null); assert.equal(recommendation.policySnapshot.leadTimeDays, 3);
            assert.equal(r.body.data.items.find(row => row.product === String(sparse._id)).calculation.status, 'BLOCKED');
            assert.equal(recommendation.status, 'Draft');
            assert.deepEqual(recommendation.calculation.demandOutlook.map(item => [item.horizon, item.totalDemand]), [[7, 14], [14, 28], [30, 60]]);
            assert.equal(recommendation.calculation.stockCoverage.days, .5);
            assert.equal(recommendation.calculation.reliability.status, 'EVALUATED');
            assert.equal(recommendation.calculation.reliability.horizonDays, 10);
            const listed = await call('/recommendations');
            const listedProduct = listed.body.data.items.find(item => item.product === String(p._id));
            assert.equal(listedProduct.calculation.stockCoverage.days, .5);
            assert.equal(listedProduct.calculation.forecast.daily, undefined);
            assert.equal(listedProduct.calculation.forecast.backtest.windows, undefined);
        });
        await t.test('duplicate recommendations prevented, different review periods conflict', async () => { const r = await call('/recommendations/generate', 'POST', { forecastRunId: forecastRun._id, reviewPeriodDays: 7 }); assert.equal(r.status, 201); assert.equal(await Recommendation.countDocuments({ user: owner._id }), 2); assert.equal((await call('/recommendations/generate', 'POST', { forecastRunId: forecastRun._id, reviewPeriodDays: 8 })).status, 409); });
        await t.test('recommendations and policy lists isolated and detail/query injection rejected', async () => {
            assert.equal((await call(`/recommendations/${recommendation._id}`, 'GET', undefined, other._id)).status, 404);
            assert.equal((await call('/recommendations', 'GET', undefined, other._id)).body.data.items.length, 0);
            assert.equal((await call('/supplier-policies', 'GET', undefined, other._id)).body.data.items.length, 0);
            assert.equal((await call(`/recommendations/${recommendation._id}?owner=abc`)).status, 400);
            assert.equal((await call('/recommendations/generate', 'POST', { forecastRunId: forecastRun._id, reviewPeriodDays: 7 }, other._id)).status, 404);
        });
        await t.test('review then approval, atomic revisions, cross-owner and final-state protection', async () => {
            const path = `/recommendations/${recommendation._id}/status`;
            assert.equal((await call(path, 'PATCH', { status: 'Reviewed', revision: 0 }, other._id)).status, 404);
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 0 })).status, 409);
            const review = await call(path, 'PATCH', { status: 'Reviewed', revision: 0 }); assert.equal(review.status, 200); assert.equal(review.body.data.revision, 1);
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 0 })).status, 409);
            const approval = await call(path, 'PATCH', { status: 'Approved', revision: 1 }); assert.equal(approval.status, 200); assert.deepEqual(approval.body.data.audit.map(a => a.status), ['Draft', 'Reviewed', 'Approved']);
            assert.equal((await call(path, 'PATCH', { status: 'Rejected', revision: 2 })).status, 409);
        });
        await t.test('blocked recommendations may be reviewed/rejected, never approved', async () => {
            const row = await Recommendation.findOne({ user: owner._id, product: sparse._id }).lean(), path = `/recommendations/${row._id}/status`;
            assert.equal((await call(path, 'PATCH', { status: 'Reviewed', revision: 0 })).status, 200);
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 1 })).status, 409);
            assert.equal((await call(path, 'PATCH', { status: 'Rejected', revision: 1 })).status, 200);
        });
        await t.test('multi-instance generation retries and concurrent recommendation inserts deduplicate', async () => {
            const { createService } = require('../procurement/service');
            const service = createService({ now: () => now });
            const body = { ...generation, generationKey: 'concurrent-fixture-001' };
            const generated = await Promise.all(Array.from({ length: 4 }, () => service.generate(owner._id, body)));
            assert.equal(new Set(generated.map(r => String(r._id))).size, 1);
            const generatedId = generated[0]._id;
            const batches = await Promise.all(Array.from({ length: 4 }, () => service.recommendations(owner._id, { forecastRunId: String(generatedId), reviewPeriodDays: 7 })));
            assert.ok(batches.every(batch => batch.items.length === 2));
            assert.equal(await Recommendation.countDocuments({ user: owner._id, forecastRun: generatedId }), 2);
            const row = batches[0].items.find(item => String(item.product) === String(p._id));
            const path = `/recommendations/${row._id}/status`;
            assert.equal((await call(path, 'PATCH', { status: 'Reviewed', revision: 0 })).status, 200);
            await Product.updateOne({ _id: p._id }, { $set: { stock: 2 } });
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 1 })).body.code, 'STALE_STOCK');
            await Product.collection.updateOne({ _id: p._id }, { $set: { stock: 1, updatedAt: p.updatedAt } });
            await Policy.updateOne({ _id: firstPolicy._id }, { $set: { leadTimeDays: 4 } });
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 1 })).body.code, 'STALE_POLICY');
            await Policy.updateOne({ _id: firstPolicy._id }, { $set: { leadTimeDays: 3 } });
            await Recommendation.collection.updateOne({ _id: row._id }, { $unset: { 'calculation.calculationVersion': '' } });
            assert.equal((await call(path, 'PATCH', { status: 'Approved', revision: 1 })).body.code, 'STALE_CALCULATION');
        });
        await t.test('stale forecast cannot generate current recommendations', async () => { now = new Date('2026-12-01T08:00:00Z'); assert.equal((await call('/recommendations/generate', 'POST', { forecastRunId: forecastRun._id, reviewPeriodDays: 7 })).status, 409); });
        await t.test('policy soft delete retains audit snapshot', async () => { assert.equal((await call(`/supplier-policies/${firstPolicy._id}`, 'DELETE')).status, 200); assert.equal((await Policy.findById(firstPolicy._id)).active, false); assert.equal((await Recommendation.findById(recommendation._id)).policySnapshot.active, true); });
        await t.test('source invoices, products and suppliers byte-identical; no purchases created', async () => { assert.equal(await snapshot(), before); assert.equal(await mongoose.connection.collection('purchases').countDocuments(), 0); });
    } finally {
        if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
        await mongoose.connection.dropDatabase(); await mongoose.disconnect();
        if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    }
});
