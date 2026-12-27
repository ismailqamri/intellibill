const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getInvoiceDeliveryConfig } = require('../config/whatsappInvoiceDelivery');
const { sendInvoiceDocument } = require('../services/whatsappInvoiceTransport');
const { createInvoiceDeliveryService, invoiceEligibility } = require('../services/whatsappInvoiceDeliveryService');
const { createInvoiceWebhook } = require('../services/whatsappInvoiceDeliveryWebhook');
const { createInvoiceDeliveryWorker } = require('../services/whatsappInvoiceDeliveryWorker');
const { WhatsAppError } = require('../services/whatsappService');
const USER = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012', ID = '507f1f77bcf86cd799439013', CUSTOMER = '507f1f77bcf86cd799439014';
const PDF = Buffer.from('%PDF-1.7\nMOCK PDF FIXTURE ONLY\n%%EOF');
const CONFIG = { mode: 'test', sendingEnabled: true, ownerId: USER, phoneNumberId: '123', businessAccountId: '456', apiVersion: 'v27.0', accessToken: 'TEST_FIXTURE_ONLY', templateName: 'invoice_document', templateLanguage: 'en', testRecipients: ['919876543210'] };
function query(value) { return { populate() { return this; }, lean() { return this; }, sort() { return this; }, select() { return this; }, limit() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } }; }
function matches(row, q) { return Object.entries(q).every(([k, v]) => { if (k === '$or')
    return v.some(p => matches(row, p)); if (v && typeof v === 'object') {
    if ('$in' in v)
        return v.$in.includes(row[k]);
    if ('$exists' in v)
        return (row[k] !== undefined) === v.$exists;
} return String(row[k]) === String(v); }); }
function harness(options = {}) {
    const invoice = { _id: ID, user: USER, invoiceNumber: 'INV-TEST', grandTotal: 118, paidAmount: 118, balanceAmount: 0, paymentStatus: 'PAID', status: 'ISSUED', updatedAt: new Date('2026-11-29T10:00:00Z'), customer: { _id: CUSTOMER, name: 'Test customer', whatsappNumber: '9876543210' } };
    const consent = { optedIn: true, recipient: '919876543210' };
    const records = [];
    let sends = 0, renders = 0;
    const Delivery = { async create(data) { if (data.dedupeKey && records.some(r => r.dedupeKey === data.dedupeKey))
            throw Object.assign(Error('Duplicate'), { code: 11000 }); const row = { ...data, _id: String(records.length + 1).padStart(24, '0') }; records.push(row); return row; }, findOne(q) { return query(records.find(r => matches(r, q))); }, async findOneAndUpdate(q, u) { const row = records.find(r => matches(r, q)); if (row)
            Object.assign(row, u.$set); return row; }, async updateOne(q, u) { const row = records.find(r => matches(r, q)); if (row) {
            Object.assign(row, u.$set);
            for (const key of Object.keys(u.$unset || {}))
                delete row[key];
        } } };
    const service = createInvoiceDeliveryService({ Delivery, Invoice: { findOne(q) { assert.equal(String(q._id), ID); return query(String(q.user) === USER ? invoice : null); } }, Consent: { findOne: () => query(consent) }, Company: { findOne: () => query({ companyName: 'Test business' }) }, User: { exists: async () => true }, getConfig: () => options.config || CONFIG,
        render: async (saved, settings) => { renders++; assert.equal(saved.invoiceNumber, 'INV-TEST'); assert.equal(settings.companyName, 'Test business'); if (options.renderError)
            throw Error('Render failed'); return { pdf: PDF, filename: 'Invoice-INV-TEST.pdf' }; }, transport: async (payload) => { sends++; if (options.onTransport)
            await options.onTransport(payload); await payload.beforeSend(); if (options.error)
            throw options.error; return options.config?.mode === 'dry-run' ? { simulated: true } : { simulated: false, messageId: 'wamid.INVOICE_MOCK', mediaId: '789' }; } });
    return { service, records, invoice, consent, get sends() { return sends; }, get renders() { return renders; } };
}
test('invoice delivery defaults to dry-run independently of reminder production settings', () => {
    const config = getInvoiceDeliveryConfig({ WHATSAPP_MODE: 'production', WHATSAPP_SENDING_ENABLED: 'true' });
    assert.equal(config.mode, 'dry-run');
    assert.equal(config.sendingEnabled, false);
});
test('paid invoices are eligible; cancelled, walk-in, invalid number, opt-out and changed-number consent are rejected', () => {
    const h = harness();
    assert.equal(invoiceEligibility(h.invoice, h.consent), null);
    assert.equal(invoiceEligibility({ ...h.invoice, status: 'CANCELLED' }, h.consent), 'INVOICE_CANCELLED');
    assert.equal(invoiceEligibility({ ...h.invoice, customer: null }, h.consent), 'CUSTOMER_REQUIRED');
    assert.equal(invoiceEligibility({ ...h.invoice, customer: { name: 'A', whatsappNumber: 'bad' } }, h.consent), 'INVALID_NUMBER');
    assert.equal(invoiceEligibility(h.invoice, { ...h.consent, optedIn: false }), 'INVOICE_CONSENT_REQUIRED');
    assert.equal(invoiceEligibility(h.invoice, { ...h.consent, recipient: '919999999999' }), 'NUMBER_CHANGED_RECONSENT_REQUIRED');
    assert.equal(invoiceEligibility(h.invoice, { ...h.consent, optedOutAt: new Date() }), 'INVOICE_CONSENT_REQUIRED');
});
test('reminder consent alone never grants invoice PDF consent', () => { const h = harness(); assert.equal(invoiceEligibility(h.invoice, null), 'INVOICE_CONSENT_REQUIRED'); });
test('actual PDF bytes are uploaded and used as a document header attachment (mock HTTP only)', async () => {
    const calls = [];
    const result = await sendInvoiceDocument({ recipient: '919876543210', pdf: PDF, filename: 'Invoice.pdf', values: ['Customer', 'Business', 'INV-1', 'INR 118.00'], callbackId: ID }, { config: CONFIG, fetchImpl: async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => calls.length === 1 ? { id: '789' } : { messages: [{ id: 'wamid.INVOICE_MOCK' }] } }; } });
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.endsWith('/123/media'));
    assert.equal(calls[0].options.headers['Content-Type'], undefined);
    const file = calls[0].options.body.get('file');
    assert.equal(file.type, 'application/pdf');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PDF);
    const payload = JSON.parse(calls[1].options.body);
    assert.equal(payload.type, 'template');
    assert.equal(payload.template.components[0].parameters[0].type, 'document');
    assert.equal(payload.template.components[0].parameters[0].document.id, '789');
    assert.equal(payload.biz_opaque_callback_data, `invoice:${ID}`);
    assert.equal(result.messageId, 'wamid.INVOICE_MOCK');
});
test('dry-run generates no media upload/message call or fake Meta IDs', async () => {
    let calls = 0;
    const result = await sendInvoiceDocument({ recipient: '919876543210', pdf: PDF, filename: 'I.pdf', values: [], callbackId: ID }, { config: { ...CONFIG, mode: 'dry-run' }, fetchImpl: async () => { calls++; throw Error('No network allowed'); } });
    assert.deepEqual(result, { simulated: true });
    assert.equal(calls, 0);
});
test('invalid PDF, disabled sending and non-allowlisted test recipients never contact Meta', async () => {
    const data = { recipient: '919876543210', pdf: PDF, filename: 'I.pdf', values: [], callbackId: ID }, network = async () => assert.fail('Unexpected network');
    await assert.rejects(() => sendInvoiceDocument({ ...data, pdf: Buffer.from('not PDF') }, { config: CONFIG, fetchImpl: network }), e => e.code === 'INVALID_PDF');
    await assert.rejects(() => sendInvoiceDocument(data, { config: { ...CONFIG, sendingEnabled: false }, fetchImpl: network }), e => e.code === 'SENDING_DISABLED');
    await assert.rejects(() => sendInvoiceDocument({ ...data, recipient: '919999999999' }, { config: CONFIG, fetchImpl: network }), e => e.code === 'TEST_RECIPIENT_NOT_ALLOWED');
});
test('Meta upload rejection stops before any message request and redacts provider text', async () => {
    let calls = 0;
    await assert.rejects(() => sendInvoiceDocument({ recipient: '919876543210', pdf: PDF, filename: 'I.pdf', values: [], callbackId: ID }, { config: CONFIG, fetchImpl: async () => { calls++; return { ok: false, status: 400, json: async () => ({ error: { code: 131031, message: CONFIG.accessToken } }) }; } }), e => e.code === '131031' && !e.message.includes(CONFIG.accessToken));
    assert.equal(calls, 1);
});
test('message timeout remains uncertain and is never automatically retried', async () => {
    let calls = 0;
    await assert.rejects(() => sendInvoiceDocument({ recipient: '919876543210', pdf: PDF, filename: 'I.pdf', values: [], callbackId: ID }, { config: CONFIG, fetchImpl: async () => { if (++calls === 1)
            return { ok: true, json: async () => ({ id: '789' }) }; throw Error('Timeout'); } }), e => e.code === 'DELIVERY_UNCERTAIN' && e.uncertain);
    assert.equal(calls, 2);
});
test('opt-out after media upload prevents the message POST', async () => {
    let calls = 0;
    await assert.rejects(() => sendInvoiceDocument({ recipient: '919876543210', pdf: PDF, filename: 'I.pdf', values: [], callbackId: ID, beforeSend: async () => { throw new WhatsAppError('OPTED_OUT', 'Stopped'); } }, { config: CONFIG, fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ id: '789' }) }; } }), e => e.code === 'OPTED_OUT');
    assert.equal(calls, 1);
});
test('automatic/manual queue race reserves one delivery for an invoice and mode', async () => {
    const h = harness();
    const results = await Promise.all([h.service.enqueue(USER, ID, 'automatic'), h.service.enqueue(USER, ID, 'manual')]);
    assert.equal(results.filter(r => r.queued).length, 1);
    assert.equal(results.find(r => !r.queued).code, 'DUPLICATE_DELIVERY');
    assert.equal(h.records.length, 1);
});
test('another owner cannot enqueue, inspect or generate an invoice PDF', async () => {
    const h = harness();
    await assert.rejects(() => h.service.enqueue(OTHER, ID), e => e.code === 'NOT_FOUND');
    assert.equal(h.records.length, 0);
    assert.equal(h.renders, 0);
});
test('queue records skipped consent failures without reserving a send', async () => {
    const h = harness();
    h.consent.optedIn = false;
    const result = await h.service.enqueue(USER, ID);
    assert.equal(result.code, 'INVOICE_CONSENT_REQUIRED');
    assert.equal(result.delivery.dedupeKey, undefined);
    assert.equal(h.sends, 0);
});
test('worker stores PDF bytes/hash and acceptance without claiming delivery', async () => {
    const h = harness();
    const { delivery } = await h.service.enqueue(USER, ID);
    const result = await h.service.dispatch(delivery._id);
    assert.equal(h.renders, 1);
    assert.equal(h.sends, 1);
    assert.deepEqual(result.pdf, PDF);
    assert.equal(result.pdfSha256.length, 64);
    assert.equal(result.status, 'queued');
    assert.equal(result.outcome, 'accepted');
    assert.equal(result.messageId, 'wamid.INVOICE_MOCK');
    await h.service.dispatch(delivery._id);
    assert.equal(h.sends, 1);
});
test('dry-run still renders/stores the actual PDF with simulated outcome', async () => {
    const h = harness({ config: { ...CONFIG, mode: 'dry-run' } });
    const { delivery } = await h.service.enqueue(USER, ID);
    const result = await h.service.dispatch(delivery._id);
    assert.equal(h.renders, 1);
    assert.equal(result.outcome, 'simulated');
    assert.equal(result.messageId, undefined);
    assert.equal(result.mediaId, undefined);
});
test('PDF-generation failure never invokes transport', async () => {
    const h = harness({ renderError: true });
    const { delivery } = await h.service.enqueue(USER, ID);
    const result = await h.service.dispatch(delivery._id);
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'PDF_GENERATION_FAILED');
    assert.equal(h.sends, 0);
});
test('consent recheck at dispatch blocks previously queued work', async () => {
    const h = harness();
    const { delivery } = await h.service.enqueue(USER, ID);
    h.consent.optedIn = false;
    const result = await h.service.dispatch(delivery._id);
    assert.equal(result.error.code, 'INVOICE_CONSENT_REQUIRED');
    assert.equal(h.sends, 0);
});
test('updated invoice between rendering and messaging is blocked', async () => {
    let h;
    h = harness({ onTransport: async () => { h.invoice.updatedAt = new Date('2026-11-29T11:00:00Z'); } });
    const { delivery } = await h.service.enqueue(USER, ID);
    const result = await h.service.dispatch(delivery._id);
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'INVOICE_CHANGED');
});
test('uncertain attempts retain reservation and are not dispatched twice', async () => {
    const h = harness({ error: new WhatsAppError('DELIVERY_UNCERTAIN', 'Uncertain', true) });
    const { delivery } = await h.service.enqueue(USER, ID);
    const result = await h.service.dispatch(delivery._id);
    assert.equal(result.outcome, 'uncertain');
    assert.equal(result.status, 'queued');
    await h.service.dispatch(delivery._id);
    assert.equal(h.sends, 1);
    assert.equal((await h.service.enqueue(USER, ID)).code, 'DUPLICATE_DELIVERY');
});
test('existing GST renderer generates real PDF bytes server-side', async () => {
    const { renderSavedInvoicePdf } = require('../services/invoicePdfService');
    const result = await renderSavedInvoicePdf({ invoiceNumber: 'PDF-TEST', items: [{ productName: 'Soap', hsnCode: '1234', quantity: 1, rate: 30, gstRate: 5, amount: 30 }], taxableAmount: 28.57, cgst: .72, sgst: .71, totalTax: 1.43, grandTotal: 30 }, { companyName: 'PDF TEST SELLER' });
    assert.equal(result.pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(result.pdf.length > 1000);
    assert.equal(result.filename, 'Invoice-PDF-TEST.pdf');
    assert.ok(result.pdf.toString('latin1').includes('PDF TEST SELLER'));
    const zlib = require('node:zlib');
    const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const tb = Buffer.from(t); const cb = Buffer.alloc(4); cb.writeUInt32BE(crc(Buffer.concat([tb, d]))); return Buffer.concat([l, tb, d, cb]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0]))), chunk('IEND', Buffer.alloc(0))]);
    const withLogo = await renderSavedInvoicePdf({ invoiceNumber: 'PDF-LOGO', items: [{ productName: 'Soap', hsnCode: '1234', quantity: 1, rate: 30, gstRate: 5, amount: 30 }], taxableAmount: 28.57, cgst: .72, sgst: .71, totalTax: 1.43, grandTotal: 30 }, { companyName: 'PDF LOGO SELLER', logoUrl: `data:image/png;base64,${png.toString('base64')}` });
    assert.ok(withLogo.pdf.toString('latin1').includes('/Subtype /Image'));
});
function webhookHarness() {
    const jobs = [{ _id: ID, user: USER, mode: 'test', recipient: '919876543210', phoneNumberId: '123', businessAccountId: '456', status: 'queued', outcome: 'accepted', dispatchStartedAt: new Date(), messageId: 'wamid.INVOICE_MOCK' }], events = [], invoiceStops = [], contactStops = [];
    const Delivery = { findOne: q => query(jobs.find(j => matches(j, q))), exists: async (q) => jobs.some(j => matches(j, q)), async updateOne(q, u) { const row = jobs.find(j => matches(j, q)); if (row) {
            Object.assign(row, u.$set);
            for (const key of Object.keys(u.$unset || {}))
                delete row[key];
        } } };
    const Event = { async findOneAndUpdate(q, u) { let e = events.find(e => e.eventKey === q.eventKey); if (!e) {
            e = { ...u.$setOnInsert, _id: String(events.length + 1) };
            events.push(e);
        } return e; }, async updateOne(q, u) { Object.assign(events.find(e => e._id === q._id), u.$set); }, find: () => query(events.filter(e => !e.processedAt)) };
    const service = createInvoiceWebhook({
        Delivery, Event,
        Consent: { updateMany: async (q, u) => invoiceStops.push({ q, u }) },
        Contact: { updateMany: async (q, u) => contactStops.push({ q, u }) },
    });
    const payload = (status = 'delivered') => ({ object: 'whatsapp_business_account', entry: [{ id: '456', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' }, statuses: [{ id: 'wamid.INVOICE_MOCK', recipient_id: '919876543210', status, timestamp: '1795950000', biz_opaque_callback_data: `invoice:${ID}` }] } }] }] });
    return { service, jobs, events, invoiceStops, contactStops, payload };
}
test('invoice webhooks deduplicate and never downgrade read to sent/failed', async () => {
    const h = webhookHarness();
    await h.service.handle(h.payload(), CONFIG);
    await h.service.handle(h.payload(), CONFIG);
    assert.equal(h.events.length, 1);
    assert.equal(h.jobs[0].status, 'delivered');
    await h.service.handle(h.payload('read'), CONFIG);
    await h.service.handle(h.payload('sent'), CONFIG);
    await h.service.handle(h.payload('failed'), CONFIG);
    assert.equal(h.jobs[0].status, 'read');
});
test('early invoice callback identifies delivery before message ID persistence', async () => {
    const h = webhookHarness();
    delete h.jobs[0].messageId;
    await h.service.handle(h.payload('read'), CONFIG);
    assert.equal(h.jobs[0].status, 'read');
    assert.equal(h.jobs[0].messageId, 'wamid.INVOICE_MOCK');
});
test('foreign account/recipient and reminder callback IDs cannot mutate invoice jobs', async () => {
    const h = webhookHarness();
    const foreign = h.payload();
    foreign.entry[0].id = 'other';
    await h.service.handle(foreign, CONFIG);
    assert.equal(h.events.length, 0);
    const other = h.payload();
    other.entry[0].changes[0].value.statuses[0].recipient_id = '919999999999';
    await h.service.handle(other, CONFIG);
    assert.equal(h.jobs[0].status, 'queued');
    const reminder = h.payload();
    reminder.entry[0].changes[0].value.statuses[0].id = 'wamid.REMINDER';
    reminder.entry[0].changes[0].value.statuses[0].biz_opaque_callback_data = ID;
    await h.service.handle(reminder, CONFIG);
    assert.equal(h.jobs[0].status, 'queued');
});
test('signed STOP processing revokes invoice and Agent contact consent for the configured owner', async () => {
    const h = webhookHarness();
    const p = h.payload();
    p.entry[0].changes[0].value.messages = [{ from: '919876543210', timestamp: '1795950000', text: { body: 'STOP' } }];
    await h.service.handle(p, CONFIG);
    assert.equal(h.invoiceStops.length, 1);
    assert.deepEqual(h.contactStops, h.invoiceStops);
    assert.equal(h.invoiceStops[0].q.user, USER);
    assert.equal(h.invoiceStops[0].u.$set.optedIn, false);
    assert.ok(h.invoiceStops[0].q.$or.some(condition => condition.consentAt?.$lte instanceof Date));
});
test('invoice routes require JWT and a still-existing user', () => {
    const { router } = require('../routes/whatsappInvoiceDeliveryRoutes');
    assert.equal(router.stack[0].handle.name, 'protect');
    assert.equal(router.stack[1].handle.name, 'requireInvoiceDeliveryUser');
});
test('worker limits a tick and ignores overlapping invocations', async () => {
    let resolve, dispatches = 0;
    const barrier = new Promise(r => { resolve = r; });
    const worker = createInvoiceDeliveryWorker({ Delivery: { find: () => query([{ _id: ID }]) }, reconcile: async () => { }, dispatch: async () => { dispatches++; await barrier; } });
    const first = worker.tick();
    await new Promise(r => setImmediate(r));
    await worker.tick();
    assert.equal(dispatches, 1);
    resolve();
    await first;
});
test('automatic queue failure does not turn a saved sale into an error', async (t) => {
    const Invoice = require('../models/Invoice'), Product = require('../models/Product'), Company = require('../models/CompanySettings');
    t.mock.method(Product, 'findById', async () => ({ _id: ID, name: 'Soap', price: 30, gstRate: 5, stock: 10 }));
    t.mock.method(Product, 'findByIdAndUpdate', async () => ({}));
    t.mock.method(Company, 'findOne', async () => ({ currentInvoiceNumber: 1, financialYear: '2026-27', save: async () => { } }));
    t.mock.method(Invoice, 'create', async (data) => ({ ...data, _id: ID }));
    t.mock.method(require('../middleware/whatsappInvoiceDeliveryMiddleware'), 'initializeInvoiceDelivery', async () => { });
    t.mock.method(require('../services/whatsappInvoiceDeliveryService'), 'enqueue', async () => { throw Error('Queue down'); });
    const response = { status(n) { this.code = n; return this; }, json(body) { this.body = body; } };
    await require('../controllers/invoiceController').createInvoice({ user: { id: USER }, body: { walkInCustomer: { name: 'Test' }, items: [{ productId: ID, quantity: 1 }] } }, response);
    assert.equal(response.code, 201);
    assert.equal(response.body.invoiceDelivery.code, 'DELIVERY_QUEUE_UNAVAILABLE');
    assert.equal(response.body.invoice.invoiceNumber, '1/2026-27');
});
test('failed invoice webhook stores a sanitized error code', async () => {
    const h = webhookHarness();
    const payload = h.payload('failed');
    payload.entry[0].changes[0].value.statuses[0].errors = [{ code: 131031, message: 'RAW PROVIDER TEXT' }];
    await h.service.handle(payload, CONFIG);
    assert.equal(h.jobs[0].status, 'failed');
    assert.equal(h.jobs[0].error.code, '131031');
    assert.equal(h.jobs[0].error.message.includes('RAW PROVIDER TEXT'), false);
});
