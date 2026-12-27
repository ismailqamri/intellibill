const mongoose = require('mongoose');
const { Schema } = mongoose;
const ref = model => ({ type: Schema.Types.ObjectId, ref: model, required: true, immutable: true });
const finite = { validator: Number.isFinite, message: 'Must be finite' };
const quantity = (min, max = 1000000000) => ({ type: Number, required: true, min, max, validate: finite });
const policySchema = new Schema({
    user: ref('User'), product: ref('Product'), supplier: ref('Supplier'),
    leadTimeDays: { ...quantity(0, 60), validate: { validator: Number.isInteger, message: 'Whole days required' } },
    moq: quantity(0), packSize: { ...quantity(0.000001), validate: { validator: n => Number.isFinite(n) && Math.abs(n * 1000000 - Math.round(n * 1000000)) <= .00001, message: 'Up to six decimal places required' } }, safetyStock: quantity(0),
    preferred: { type: Boolean, default: false }, active: { type: Boolean, default: true },
}, { timestamps: true, strict: 'throw' });
policySchema.index({ user: 1, product: 1, supplier: 1 }, { unique: true });
policySchema.index({ user: 1, product: 1 }, { unique: true, partialFilterExpression: { preferred: true, active: true }, name: 'one_active_preferred_supplier' });
policySchema.index({ user: 1, createdAt: -1, _id: -1 });
const forecastSchema = new Schema({
    user: ref('User'), generationKey: { type: String, required: true, maxlength: 80, immutable: true },
    inputHash: { type: String, required: true, immutable: true }, engineVersion: { type: String, required: true, immutable: true },
    productIds: [{ type: Schema.Types.ObjectId, ref: 'Product' }], horizon: { type: Number, enum: [7, 14, 30], required: true },
    recommendationReviewPeriodDays: { type: Number, min: 1, max: 30 },
    range: { type: Schema.Types.Mixed, required: true, immutable: true }, source: { type: Schema.Types.Mixed, required: true, immutable: true },
    histories: { type: [Schema.Types.Mixed], required: true, immutable: true }, results: { type: [Schema.Types.Mixed], required: true, immutable: true },
}, { timestamps: true, strict: 'throw' });
forecastSchema.index({ user: 1, generationKey: 1 }, { unique: true });
forecastSchema.index({ user: 1, createdAt: -1, _id: -1 });
const recommendationSchema = new Schema({
    user: ref('User'), forecastRun: ref('ProcurementForecastRun'), product: ref('Product'), supplier: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    status: { type: String, enum: ['Draft', 'Reviewed', 'Approved', 'Rejected'], default: 'Draft' },
    revision: { type: Number, default: 0, min: 0 },
    calculation: { type: Schema.Types.Mixed, required: true, immutable: true },
    policySnapshot: { type: Schema.Types.Mixed, default: null, immutable: true },
    stockObservedAt: { type: Date, required: true, immutable: true },
    audit: [{ _id: false, status: { type: String, required: true }, at: { type: Date, required: true }, actor: ref('User') }],
}, { timestamps: true, strict: 'throw' });
recommendationSchema.index({ user: 1, forecastRun: 1, product: 1 }, { unique: true });
recommendationSchema.index({ user: 1, createdAt: -1, _id: -1 });
module.exports = {
    SupplierProductPolicy: mongoose.models.SupplierProductPolicy || mongoose.model('SupplierProductPolicy', policySchema),
    ForecastRun: mongoose.models.ProcurementForecastRun || mongoose.model('ProcurementForecastRun', forecastSchema),
    ProcurementRecommendation: mongoose.models.ProcurementRecommendation || mongoose.model('ProcurementRecommendation', recommendationSchema),
};
