const crypto = require('node:crypto');
const Product = require('../models/Product');
const Supplier = require('../models/Supplier');
const models = require('./models');
const { getHistory } = require('./demandHistoryService');
const { ProcurementError, objectId } = require('./validation');
const { VERSION, forecastProduct, weeklyHistory } = require('./forecastEngine');
const { calculateRecommendation } = require('./calculation');
const { keys, number, policyInput, forecastInput, pagination, statusInput, freshCutoff } = require('./input');
const fail = (code, message, status = 400) => { throw new ProcurementError(code, message, status); };
function createService({ ProductModel = Product, SupplierModel = Supplier, Policy = models.SupplierProductPolicy, Run = models.ForecastRun, Recommendation = models.ProcurementRecommendation, history = getHistory, now = () => new Date() } = {}) {
    const ready = () => Promise.all([Policy.init(), Run.init(), Recommendation.init()]);
    async function owned(Model, owner, id, label) {
        const record = await Model.findOne({ _id: objectId(String(id), `${label} ID`), user: owner }).maxTimeMS(5000).lean();
        if (!record) fail('NOT_FOUND', `${label} was not found in your account.`, 404);
        return record;
    }
    async function list(Model, owner, query, select, extra = {}) {
        const { page, limit, skip } = pagination(query);
        const filter = { user: owner, ...extra };
        const rows = await Model.find(filter).select(select).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit + 1).maxTimeMS(5000).lean();
        return { items: rows.slice(0, limit), page, limit, hasMore: rows.length > limit };
    }
    async function catalog(owner, query) {
        keys(query, ['page', 'limit', 'kind']);
        if (!['products', 'suppliers'].includes(query.kind)) fail('INVALID_KIND', 'kind must be products or suppliers.');
        const { kind, ...paging } = query;
        return list(kind === 'products' ? ProductModel : SupplierModel, owner, paging, kind === 'products' ? '_id name stock reorderLevel' : '_id name', kind === 'suppliers' ? { isActive: true } : {});
    }
    async function savePolicy(owner, body, id) {
        const input = policyInput(body);
        await ready();
        const [product, supplier] = await Promise.all([owned(ProductModel, owner, input.product, 'Product'), owned(SupplierModel, owner, input.supplier, 'Supplier')]);
        if (input.active && supplier.isActive === false) fail('SUPPLIER_INACTIVE', 'Select an active supplier.');
        if (id) {
            const existing = await owned(Policy, owner, id, 'Supplier policy');
            if (String(existing.product) !== String(product._id) || String(existing.supplier) !== String(supplier._id)) fail('IMMUTABLE_RELATIONSHIP', 'A policy’s product and supplier cannot be changed. Create another policy for a different relationship.');
            const values = { leadTimeDays: input.leadTimeDays, moq: input.moq, packSize: input.packSize, safetyStock: input.safetyStock, preferred: input.preferred, active: input.active };
            return Policy.findOneAndUpdate({ _id: existing._id, user: owner }, { $set: values }, { returnDocument: 'after', runValidators: true }).maxTimeMS(5000).lean();
        }
        return (await Policy.create({ ...input, user: owner })).toObject();
    }
    async function deletePolicy(owner, id) {
        const existing = await owned(Policy, owner, id, 'Supplier policy');
        return Policy.findOneAndUpdate({ _id: existing._id, user: owner }, { $set: { active: false, preferred: false } }, { returnDocument: 'after', runValidators: true }).maxTimeMS(5000).lean();
    }
    async function generate(owner, body) {
        const input = forecastInput(body, now()), { range, horizon, generationKey } = input;
        await ready();
        const inputHash = crypto.createHash('sha256').update(JSON.stringify({ ids: range.productIds, from: range.from, to: range.to, horizon })).digest('hex');
        const prior = await Run.findOne({ user: owner, generationKey }).maxTimeMS(5000).lean();
        if (prior) {
            if (prior.inputHash !== inputHash) fail('KEY_REUSED', 'generationKey is already used for different inputs.', 409);
            return prior;
        }
        const data = await history(owner, range);
        const results = data.products.map(product => ({ ...forecastProduct(product, range.to, horizon), weeklyHistory: weeklyHistory(product.daily) }));
        try {
            return (await Run.create({ user: owner, generationKey, inputHash, engineVersion: VERSION, productIds: range.productIds, horizon, range: data.range, source: data.source, histories: data.products, results })).toObject();
        } catch (error) {
            if (error.code !== 11000) throw error;
            const winner = await Run.findOne({ user: owner, generationKey }).maxTimeMS(5000).lean();
            if (!winner || winner.inputHash !== inputHash) fail('KEY_REUSED', 'generationKey was concurrently used for different inputs.', 409);
            return winner;
        }
    }
    async function recommendations(owner, body) {
        keys(body, ['forecastRunId', 'reviewPeriodDays']);
        const run = await owned(Run, owner, body.forecastRunId, 'Forecast run');
        const reviewPeriodDays = number(body.reviewPeriodDays, 'Review period', 1, 30, true);
        if (!freshCutoff(run.range.to, now())) fail('STALE_FORECAST', 'Generate a forecast ending yesterday before making current procurement recommendations.', 409);
        await ready();
        const claim = await Run.findOneAndUpdate({ _id: run._id, user: owner, $or: [{ recommendationReviewPeriodDays: { $exists: false } }, { recommendationReviewPeriodDays: reviewPeriodDays }] }, { $set: { recommendationReviewPeriodDays: reviewPeriodDays } }, { returnDocument: 'after' }).maxTimeMS(5000).lean();
        if (!claim) fail('RUN_ALREADY_RECOMMENDED', 'This run is already assigned another review period. Generate a new run.', 409);
        const ids = run.productIds;
        const products = await ProductModel.find({ user: owner, _id: { $in: ids } }).limit(20).maxTimeMS(5000).lean();
        if (products.length !== ids.length) fail('PRODUCT_NOT_FOUND', 'A forecast product is no longer owned or available.', 404);
        const policies = await Policy.find({ user: owner, product: { $in: ids }, active: true }).limit(201).maxTimeMS(5000).lean();
        if (policies.length > 200) fail('POLICY_LIMIT', 'Too many active policies for this batch. Use fewer products.', 422);
        const suppliers = await SupplierModel.find({ user: owner, _id: { $in: policies.map(policy => policy.supplier) }, isActive: true }).select('_id name').limit(200).maxTimeMS(5000).lean();
        const supplierMap = new Map(suppliers.map(s => [String(s._id), s]));
        const snapshots = products.map(product => {
            const candidates = policies.filter(policy => String(policy.product) === String(product._id) && supplierMap.has(String(policy.supplier)));
            const preferred = candidates.filter(p => p.preferred);
            const selected = preferred.length === 1 ? preferred[0] : candidates.length === 1 ? candidates[0] : null;
            const policy = selected ? { ...selected, supplier: supplierMap.get(String(selected.supplier)) } : null;
            const historical = run.histories.find(h => h.productId === String(product._id));
            const calculation = calculateRecommendation(product, policy, historical, run.range.to, reviewPeriodDays);
            return { user: owner, forecastRun: run._id, product: product._id, supplier: selected?.supplier, calculation, policySnapshot: policy, stockObservedAt: now(), status: 'Draft', revision: 0, audit: [{ status: 'Draft', at: now(), actor: owner }] };
        });
        // Per-run/product unique index and setOnInsert make retries/concurrent requests idempotent.
        const existing = await Recommendation.find({ user: owner, forecastRun: run._id }).limit(20).maxTimeMS(5000).lean();
        if (existing.some(row => row.calculation.reviewPeriodDays !== reviewPeriodDays)) fail('RUN_ALREADY_RECOMMENDED', 'This run already has recommendations with another review period. Generate a new forecast run.', 409);
        for (const snapshot of snapshots) {
            try { await Recommendation.updateOne({ user: owner, forecastRun: run._id, product: snapshot.product }, { $setOnInsert: snapshot }, { upsert: true, runValidators: true }).maxTimeMS(5000); }
            catch (error) { if (error.code !== 11000) throw error; }
        }
        const items = await Recommendation.find({ user: owner, forecastRun: run._id }).limit(20).maxTimeMS(5000).lean();
        if (items.some(row => row.calculation.reviewPeriodDays !== reviewPeriodDays)) fail('RUN_ALREADY_RECOMMENDED', 'A concurrent request used another review period. Generate a new forecast run.', 409);
        return { items, generatedAt: now().toISOString(), summary: { analyzed: items.length, requiringReorder: items.filter(r => r.calculation.suggestedOrderQuantity > 0).length, critical: items.filter(r => r.calculation.priority === 'Critical').length, blocked: items.filter(r => r.calculation.status === 'BLOCKED').length } };
    }
    async function changeStatus(owner, id, body) {
        statusInput(body);
        const current = await owned(Recommendation, owner, id, 'Recommendation');
        if (current.revision !== body.revision) fail('REVISION_CONFLICT', 'Recommendation changed; refresh before reviewing.', 409);
        const transitions = { Draft: ['Reviewed', 'Rejected'], Reviewed: ['Approved', 'Rejected'], Approved: [], Rejected: [] };
        if (!transitions[current.status].includes(body.status)) fail('INVALID_TRANSITION', 'Review Draft before approval. Approved and Rejected are final.', 409);
        if (body.status === 'Approved') {
            if (current.calculation.calculationVersion !== 'purchase-assistant-2') fail('STALE_CALCULATION', 'Generate a fresh run and recommendation using the corrected purchasing calculation before approval.', 409);
            if (current.calculation.status !== 'CALCULATED') fail('BLOCKED_RECOMMENDATION', 'Incomplete calculations cannot be approved.', 409);
            const run = await owned(Run, owner, current.forecastRun, 'Forecast run');
            if (!freshCutoff(run.range.to, now())) fail('STALE_FORECAST', 'Recommendation is stale. Generate a fresh run.', 409);
            const product = await owned(ProductModel, owner, current.product, 'Product');
            if (product.stock !== current.calculation.currentStock) fail('STALE_STOCK', 'Stock changed since this calculation. Generate a fresh forecast and recommendation.', 409);
            const policy = await owned(Policy, owner, current.policySnapshot._id, 'Supplier policy');
            if (!policy.active || ['leadTimeDays', 'moq', 'packSize', 'safetyStock'].some(key => policy[key] !== current.policySnapshot[key])) fail('STALE_POLICY', 'Supplier policy changed. Generate a fresh forecast and recommendation.', 409);
            const supplier = await owned(SupplierModel, owner, current.supplier, 'Supplier');
            if (supplier.isActive === false) fail('SUPPLIER_INACTIVE', 'Supplier is no longer active.', 409);
        }
        const updated = await Recommendation.findOneAndUpdate({ _id: current._id, user: owner, revision: current.revision, status: current.status }, { $set: { status: body.status }, $inc: { revision: 1 }, $push: { audit: { status: body.status, at: now(), actor: owner } } }, { returnDocument: 'after', runValidators: true }).maxTimeMS(5000).lean();
        if (!updated) fail('REVISION_CONFLICT', 'Recommendation changed; refresh before reviewing.', 409);
        return updated;
    }
    return { catalog, savePolicy, deletePolicy, generate, recommendations, changeStatus,
        listPolicies: (owner, query) => list(Policy, owner, query, ''),
        listRuns: (owner, query) => list(Run, owner, query, '-histories -results.backtest.windows -source -inputHash'),
        listRecommendations: (owner, query) => list(Recommendation, owner, query, '-audit -policySnapshot -calculation.forecast.daily -calculation.forecast.backtest.windows'),
        getRun: (owner, id) => owned(Run, owner, id, 'Forecast run'),
        getRecommendation: (owner, id) => owned(Recommendation, owner, id, 'Recommendation'),
        async evaluate(owner, body) { const run = await generate(owner, body); return { forecastRunId: run._id, results: run.results.map(r => ({ productId: r.productId, productName: r.productName, method: r.method, backtest: r.backtest })) }; },
    };
}
module.exports = { createService };
