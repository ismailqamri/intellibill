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
}, { collection: 'supplierproductpolicies', timestamps: true, strict: 'throw' });
policySchema.index({ user: 1, product: 1, supplier: 1 }, { unique: true });
policySchema.index({ user: 1, product: 1 }, { unique: true, partialFilterExpression: { preferred: true, active: true }, name: 'one_active_preferred_supplier' });
policySchema.index({ user: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.models.SupplierProductPolicy || mongoose.model('SupplierProductPolicy', policySchema);
