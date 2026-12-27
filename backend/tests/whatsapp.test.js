const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { getWhatsAppConfig, publicConnection } = require('../config/whatsapp');
const { normalizeIndianNumber, eligibility, weekKey, weeklySlot, inBusinessHours, signatureValid, templateValues } = require('../utils/whatsapp');
const { sendTemplate, WhatsAppError } = require('../services/whatsappService');
const { createReminderService, DEFAULT_SETTINGS } = require('../services/whatsappReminderService');
const { createWebhookService } = require('../services/whatsappWebhookService');
const { createScheduler } = require('../services/whatsappScheduler');
const USER = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012', ID = '507f1f77bcf86cd799439013', CUSTOMER = '507f1f77bcf86cd799439014';
const NOW = new Date('2026-11-28T04:30:00Z'); // Saturday 10:00 IST
const config = { mode: 'test', sendingEnabled: true, ownerId: USER, phoneNumberId: '123', businessAccountId: '456', apiVersion: 'v27.0', accessToken: 'TEST_ONLY_NOT_A_REAL_TOKEN', templateName: 'payment_reminder', templateLanguage: 'en', testRecipients: ['919876543210'] };
const customer = { _id: CUSTOMER, name: 'Test customer', whatsappNumber: '+91 98765 43210' };
const invoice = () => ({ _id: ID, user: USER, customer: { ...customer }, invoiceNumber: '1/2026-27', balanceAmount: 500, paymentStatus: 'PARTIAL', status: 'ISSUED', dueDate: '2026-12-01' });
const contact = () => ({ user: USER, customer: CUSTOMER, recipient: '919876543210', optedIn: true, consentAt: NOW });
const settings = () => ({ ...DEFAULT_SETTINGS, businessName: 'IntelliBill Demo', weeklyEnabled: true });
function query(value) { return { populate() { return this; }, select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } }; }
function matches(row, q) {
    return Object.entries(q).every(([k, v]) => {
        if (k === '$or')
            return v.some(part => matches(row, part));
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            if ('$in' in v)
                return v.$in.includes(row[k]);
            if ('$exists' in v)
                return (row[k] !== undefined) === v.$exists;
        }
        return String(row[k]) === String(v);
    });
}
function harness(options = {}) {
    let current = invoice(), currentContact = contact(), currentSettings = settings(), reads = 0, sends = 0;
    const records = [];
    const Invoice = { findOne(q) { assert.deepEqual(Object.keys(q).sort(), ['_id', 'user']); reads++; if (options.payBeforeDispatch && reads > 1)
            current.balanceAmount = 0; return query(q.user === current.user && q._id === current._id ? current : null); } };
    const Contact = { findOne(q) { assert.equal(q.user, USER); return query(currentContact); } };
    const Settings = { findOne(q) { assert.equal(q.user, USER); return query(currentSettings); } };
    const Reminder = { async create(data) { if (data.dedupeKey && records.some(r => r.dedupeKey === data.dedupeKey))
            throw Object.assign(new Error('duplicate'), { code: 11000 }); const record = { ...data, _id: String(records.length + 1).padStart(24, '0'), save: async () => { } }; records.push(record); return record; }, async updateOne(q, update) { const row = records.find(r => matches(r, q)); if (row)
            Object.assign(row, update.$set); }, findOne(q) { return query(records.find(r => matches(r, q)) || null); } };
    const service = createReminderService({ Invoice, Contact, Settings, Reminder, getConfig: () => options.config || config, now: () => NOW, sendTemplate: async (payload) => { sends++; if (options.onSend)
            await options.onSend(records[0], payload); if (options.sendError)
            throw options.sendError; return options.config?.mode === 'dry-run' ? { simulated: true } : { simulated: false, messageId: 'wamid.MOCK_ONLY' }; } });
    return { service, records, get sends() { return sends; }, current, currentContact, currentSettings };
}
test('Indian mobile normalization accepts local, +91 and leading zero formats', () => {
    for (const number of ['9876543210', '+91 98765-43210', '09876543210', '919876543210'])
        assert.equal(normalizeIndianNumber(number), '919876543210');
});
test('invalid, non-Indian, extension and missing numbers are rejected', () => {
    for (const number of [undefined, null, '', '123', '+1 2025551234', '9999999999999', '9876543210 ext 2', '5123456789'])
        assert.equal(normalizeIndianNumber(number), null);
});
test('eligibility blocks paid, cancelled, no customer, no number and opt-out', () => {
    assert.equal(eligibility({ ...invoice(), balanceAmount: 0 }, contact()), 'INVOICE_PAID');
    assert.equal(eligibility({ ...invoice(), paymentStatus: 'PAID' }, contact()), 'INVOICE_PAID');
    assert.equal(eligibility({ ...invoice(), status: 'CANCELLED' }, contact()), 'INVOICE_CANCELLED');
    assert.equal(eligibility({ ...invoice(), cancelledAt: NOW }, contact()), 'INVOICE_CANCELLED');
    assert.equal(eligibility({ ...invoice(), customer: null }, contact()), 'CUSTOMER_REQUIRED');
    assert.equal(eligibility({ ...invoice(), customer: { ...customer, whatsappNumber: '' } }, contact()), 'INVALID_WHATSAPP_NUMBER');
    assert.equal(eligibility(invoice(), { ...contact(), optedIn: false }), 'CONSENT_REQUIRED');
    assert.equal(eligibility(invoice(), { ...contact(), optedOutAt: NOW }), 'CONSENT_REQUIRED');
    assert.equal(eligibility(invoice(), null), 'CONSENT_REQUIRED');
});
test('partially paid invoice uses the outstanding amount and changed numbers need new consent', () => {
    assert.equal(eligibility(invoice(), contact()), null);
    assert.equal(eligibility(invoice(), { ...contact(), recipient: '919999999999' }), 'NUMBER_CHANGED_RECONSENT_REQUIRED');
    assert.deepEqual(templateValues(invoice(), 'Test business'), ['Test customer', 'Test business', '1/2026-27', 'INR 500.00', '01 Dec 2026']);
});
test('business hours and weekly slot use IST, including UTC date boundaries', () => {
    assert.equal(weeklySlot(settings(), NOW), true);
    assert.equal(weeklySlot(settings(), new Date('2026-11-29T04:30:00Z')), false);
    assert.equal(inBusinessHours(settings(), new Date('2026-11-28T12:30:00Z')), false); // 18:00 end excluded
    assert.equal(weekKey(new Date('2026-11-29T19:00:00Z')), '2026-11-30');
    assert.equal(weekKey(new Date('2026-11-29T18:00:00Z')), '2026-11-23');
});
test('configuration defaults to dry-run and exposes no credentials', () => {
    const c = getWhatsAppConfig({ WHATSAPP_ACCESS_TOKEN: 'SECRET_TEST_VALUE' });
    assert.equal(c.mode, 'dry-run');
    assert.equal(c.sendingEnabled, false);
    assert.equal(JSON.stringify(publicConnection(c)).includes('SECRET_TEST_VALUE'), false);
    assert.equal(getWhatsAppConfig({ WHATSAPP_MODE: 'typo', WHATSAPP_SENDING_ENABLED: 'true' }).mode, 'disabled');
});
test('test mode requires all configuration and a recipient allowlist', () => {
    const env = { WHATSAPP_MODE: 'test', WHATSAPP_SENDING_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_BUSINESS_ACCOUNT_ID: '456', WHATSAPP_API_VERSION: 'v27.0', WHATSAPP_TEMPLATE_NAME: 'test_template', WHATSAPP_TEMPLATE_LANGUAGE: 'en', WHATSAPP_APP_SECRET: 'test', WHATSAPP_VERIFY_TOKEN: 'test', WHATSAPP_OWNER_ID: USER };
    assert.equal(getWhatsAppConfig(env).sendingEnabled, false);
    assert.equal(getWhatsAppConfig({ ...env, WHATSAPP_TEST_RECIPIENTS: '+919876543210' }).sendingEnabled, true);
    assert.equal(getWhatsAppConfig({ ...env, WHATSAPP_TEST_RECIPIENTS: '919876543210', WHATSAPP_API_VERSION: '../../x' }).sendingEnabled, false);
});
test('dry-run never calls HTTP and never invents a message ID', async () => {
    let calls = 0;
    const result = await sendTemplate({ recipient: '919876543210', values: [], callbackId: ID }, { config: { ...config, mode: 'dry-run' }, fetchImpl: async () => { calls++; throw Error('Unexpected network'); } });
    assert.equal(calls, 0);
    assert.deepEqual(result, { simulated: true });
});
test('successful API response is tested with an explicit mock transport and exact template payload', async () => {
    let request;
    const result = await sendTemplate({ recipient: '919876543210', values: ['A', 'B', 'C', 'INR 500.00', 'Tomorrow'], callbackId: ID }, { config, fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ messages: [{ id: 'wamid.MOCK_ONLY' }] }) }; } });
    assert.equal(result.messageId, 'wamid.MOCK_ONLY');
    assert.equal(request.url, 'https://graph.facebook.com/v27.0/123/messages');
    const payload = JSON.parse(request.options.body);
    assert.equal(payload.type, 'template');
    assert.equal(payload.biz_opaque_callback_data, ID);
    assert.equal(payload.template.components[0].parameters.length, 5);
});
test('locked account error 131031 is sanitized and never retried', async () => {
    let calls = 0;
    await assert.rejects(() => sendTemplate({ recipient: '919876543210', values: [], callbackId: ID }, { config, fetchImpl: async () => { calls++; return { ok: false, status: 400, json: async () => ({ error: { code: 131031, message: 'TEST_ONLY_NOT_A_REAL_TOKEN' } }) }; } }), error => error.code === '131031' && !error.message.includes('TOKEN'));
    assert.equal(calls, 1);
});
test('network timeout remains uncertain rather than falsely failed or resent', async () => {
    await assert.rejects(() => sendTemplate({ recipient: '919876543210', values: [], callbackId: ID }, { config, fetchImpl: async () => { throw Error('timeout'); } }), e => e.uncertain && e.code === 'DELIVERY_UNCERTAIN');
});
test('disabled transport and non-allowlisted test recipients do not call HTTP', async () => {
    const unexpected = async () => { throw Error('Network must not run'); };
    await assert.rejects(() => sendTemplate({ recipient: '919876543210', values: [] }, { config: { ...config, sendingEnabled: false }, fetchImpl: unexpected }), e => e.code === 'SENDING_DISABLED');
    await assert.rejects(() => sendTemplate({ recipient: '919999999999', values: [] }, { config, fetchImpl: unexpected }), e => e.code === 'TEST_RECIPIENT_NOT_ALLOWED');
});
test('successful reminder stores snapshot and awaits delivery webhook', async () => {
    const h = harness();
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.ok, true);
    assert.equal(h.sends, 1);
    assert.equal(r.reminder.outstandingAmount, 500);
    assert.equal(r.reminder.status, 'queued');
    assert.equal(r.reminder.outcome, 'accepted');
    assert.equal(r.reminder.messageId, 'wamid.MOCK_ONLY');
    assert.equal(JSON.stringify(r.reminder).includes(config.accessToken), false);
});
test('paid invoice is logged as skipped and no sender executes', async () => {
    const h = harness();
    h.current.balanceAmount = 0;
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.code, 'INVOICE_PAID');
    assert.equal(h.sends, 0);
    assert.equal(h.records[0].outcome, 'skipped');
});
test('cancelled invoice is blocked by actual reminder service', async () => {
    const h = harness();
    h.current.status = 'CANCELLED';
    assert.equal((await h.service.attempt(USER, ID)).code, 'INVOICE_CANCELLED');
    assert.equal(h.sends, 0);
});
test('opt-out and missing number block actual reminder service', async () => {
    const h = harness();
    h.currentContact.optedIn = false;
    assert.equal((await h.service.attempt(USER, ID)).code, 'CONSENT_REQUIRED');
    h.currentContact.optedIn = true;
    h.current.customer.whatsappNumber = '';
    assert.equal((await h.service.attempt(USER, ID)).code, 'INVALID_WHATSAPP_NUMBER');
    assert.equal(h.sends, 0);
});
test('ownership isolation rejects another user before creating history or sending', async () => {
    const h = harness();
    await assert.rejects(() => h.service.attempt(OTHER, ID), e => e.code === 'NOT_FOUND');
    assert.equal(h.sends, 0);
    assert.equal(h.records.length, 0);
});
test('global Meta account credentials cannot be used by another configured owner', async () => {
    const h = harness({ config: { ...config, ownerId: OTHER } });
    assert.equal((await h.service.attempt(USER, ID)).code, 'ACCOUNT_NOT_ASSIGNED');
    assert.equal(h.sends, 0);
});
test('concurrent manual/weekly attempts reserve one unique weekly dispatch', async () => {
    const h = harness();
    const results = await Promise.all([h.service.attempt(USER, ID), h.service.attempt(USER, ID, 'weekly')]);
    assert.equal(h.sends, 1);
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.equal(results.find(r => !r.ok).code, 'DUPLICATE_REMINDER');
});
test('payment between reservation and dispatch stops the reminder', async () => {
    const h = harness({ payBeforeDispatch: true });
    const result = await h.service.attempt(USER, ID);
    assert.equal(result.code, 'INVOICE_PAID');
    assert.equal(h.sends, 0);
});
test('simulations remain queued/simulated without message IDs', async () => {
    const h = harness({ config: { ...config, mode: 'dry-run' } });
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.reminder.status, 'queued');
    assert.equal(r.reminder.outcome, 'simulated');
    assert.equal(r.reminder.messageId, undefined);
});
test('failed API request is persisted with sanitized error', async () => {
    const h = harness({ sendError: new WhatsAppError('131031', 'Meta account locked') });
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.code, '131031');
    assert.equal(r.reminder.status, 'failed');
    assert.equal(r.reminder.outcome, 'failed');
});
test('uncertain API request is persisted and duplicate retry blocked', async () => {
    const h = harness({ sendError: new WhatsAppError('DELIVERY_UNCERTAIN', 'Timeout', true) });
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.reminder.status, 'queued');
    assert.equal(r.reminder.outcome, 'uncertain');
    assert.equal((await h.service.attempt(USER, ID)).code, 'DUPLICATE_REMINDER');
    assert.equal(h.sends, 1);
});
test('early delivered webhook state is not overwritten by API completion', async () => {
    const h = harness({ onSend: async (record) => { record.status = 'delivered'; record.outcome = 'accepted'; } });
    const r = await h.service.attempt(USER, ID);
    assert.equal(r.reminder.status, 'delivered');
});
test('manual send outside business hours is logged without sending', async () => {
    const h = harness();
    h.currentSettings.businessStart = '11:00';
    assert.equal((await h.service.attempt(USER, ID)).code, 'OUTSIDE_BUSINESS_HOURS');
    assert.equal(h.sends, 0);
});
test('missing business name prevents reminders', async () => { const h = harness(); h.currentSettings.businessName = ''; assert.equal((await h.service.attempt(USER, ID)).code, 'BUSINESS_NAME_REQUIRED'); assert.equal(h.sends, 0); });
test('webhook signature checks exact bytes, rejects tampering and missing secrets', () => {
    const raw = Buffer.from('{"test":true}');
    const sig = 'sha256=' + crypto.createHmac('sha256', 'mock-secret').update(raw).digest('hex');
    assert.equal(signatureValid(raw, sig, 'mock-secret'), true);
    assert.equal(signatureValid(Buffer.from('{ "test":true}'), sig, 'mock-secret'), false);
    assert.equal(signatureValid(raw, sig, ''), false);
    assert.equal(signatureValid(raw, 'bad', 'mock-secret'), false);
});
function webhookHarness() {
    const reminders = [{ _id: ID, phoneNumberId: '123', businessAccountId: '456', recipient: '919876543210', mode: 'test', status: 'queued', outcome: 'accepted', messageId: 'wamid.MOCK_ONLY', dispatchStartedAt: NOW }];
    const events = [];
    const stops = [];
    const Reminder = { findOne(q) { return query(reminders.find(r => matches(r, q))); }, async updateOne(q, update) { const row = reminders.find(r => matches(r, q)); if (row)
            Object.assign(row, update.$set); } };
    const Event = { async findOneAndUpdate(q, update) { let e = events.find(e => e.eventKey === q.eventKey); if (!e) {
            e = { ...update.$setOnInsert, _id: String(events.length + 1) };
            events.push(e);
        } return e; }, async updateOne(q, u) { Object.assign(events.find(e => e._id === q._id), u.$set); }, find() { return query(events.filter(e => !e.processedAt)); } };
    const Contact = { async updateMany(q, u) { stops.push({ q, u }); } };
    const service = createWebhookService({ Reminder, Event, Contact });
    function payload(status = 'delivered', extra = {}) { return { object: 'whatsapp_business_account', entry: [{ id: '456', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' }, statuses: [{ id: 'wamid.MOCK_ONLY', recipient_id: '919876543210', status, timestamp: '1795840200', ...extra }] } }] }] }; }
    return { service, payload, reminders, events, stops };
}
test('duplicate webhook is idempotent; late sent/failed cannot downgrade read', async () => {
    const h = webhookHarness();
    await h.service.handle(h.payload(), config);
    await h.service.handle(h.payload(), config);
    assert.equal(h.events.length, 1);
    assert.equal(h.reminders[0].status, 'delivered');
    await h.service.handle(h.payload('read'), config);
    await h.service.handle(h.payload('sent'), config);
    await h.service.handle(h.payload('failed'), config);
    assert.equal(h.reminders[0].status, 'read');
});
test('failed delivery records a provider error code', async () => {
    const h = webhookHarness();
    await h.service.handle(h.payload('failed', { errors: [{ code: 131031 }] }), config);
    assert.equal(h.reminders[0].status, 'failed');
    assert.equal(h.reminders[0].error.code, '131031');
});
test('webhooks from another WABA or sender are ignored', async () => {
    const h = webhookHarness();
    const p = h.payload();
    p.entry[0].id = 'other';
    await h.service.handle(p, config);
    assert.equal(h.events.length, 0);
    const p2 = h.payload();
    p2.entry[0].changes[0].value.metadata.phone_number_id = 'other';
    await h.service.handle(p2, config);
    assert.equal(h.events.length, 0);
});
test('early webhook can correlate callback ID before API response is stored', async () => {
    const h = webhookHarness();
    delete h.reminders[0].messageId;
    await h.service.handle(h.payload('delivered', { biz_opaque_callback_data: ID }), config);
    assert.equal(h.reminders[0].status, 'delivered');
    assert.equal(h.reminders[0].messageId, 'wamid.MOCK_ONLY');
});
test('unmatched webhook remains in durable inbox for reconciliation', async () => {
    const h = webhookHarness();
    h.reminders.length = 0;
    await h.service.handle(h.payload(), config);
    assert.equal(h.events.length, 1);
    assert.equal(h.events[0].processedAt, undefined);
});
test('customer STOP revokes only configured owner and consent older than event', async () => {
    const h = webhookHarness();
    const p = h.payload();
    p.entry[0].changes[0].value.messages = [{ from: '919876543210', timestamp: '1795840200', text: { body: 'STOP' } }];
    await h.service.handle(p, config);
    assert.equal(h.stops.length, 1);
    assert.equal(h.stops[0].q.user, USER);
    assert.equal(h.stops[0].u.$set.optedIn, false);
    assert.ok(h.stops[0].q.$or);
});
test('webhook verification returns challenge without JWT; invalid tokens fail', () => {
    const c = require('../controllers/whatsappController');
    const before = process.env.WHATSAPP_VERIFY_TOKEN;
    process.env.WHATSAPP_VERIFY_TOKEN = 'test-verify-only';
    try {
        const response = { code: 0, status(n) { this.code = n; return this; }, type() { return this; }, send(s) { this.body = s; }, sendStatus(n) { this.code = n; } };
        c.verifyWebhook({ query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'test-verify-only', 'hub.challenge': '12345' } }, response);
        assert.equal(response.code, 200);
        assert.equal(response.body, '12345');
        c.verifyWebhook({ query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong' } }, response);
        assert.equal(response.code, 403);
    }
    finally {
        if (before === undefined)
            delete process.env.WHATSAPP_VERIFY_TOKEN;
        else
            process.env.WHATSAPP_VERIFY_TOKEN = before;
    }
});
test('application routes require JWT and account checks', () => {
    const { router } = require('../routes/whatsappRoutes');
    assert.equal(router.stack[0].handle.name, 'protect');
    assert.equal(router.stack[1].handle.name, 'requireWhatsAppUser');
});
test('missing JWT is rejected by existing authentication middleware', async () => {
    const { protect } = require('../middleware/authMiddleware');
    let code;
    await protect({ headers: {} }, { status(n) { code = n; return this; }, json() { } }, () => assert.fail('Unauthorized request passed'));
    assert.equal(code, 401);
});
test('rate limiter bounds manual sends per authenticated account', () => {
    const { rateLimit } = require('../middleware/whatsappMiddleware');
    const middleware = rateLimit(1);
    let next = 0, code;
    const res = { set() { return this; }, status(n) { code = n; return this; }, json() { } };
    middleware({ user: { id: USER } }, res, () => next++);
    middleware({ user: { id: USER } }, res, () => next++);
    middleware({ user: { id: OTHER } }, res, () => next++);
    assert.equal(next, 2);
    assert.equal(code, 429);
});
test('schema defines database-enforced unique claims and consent ownership', () => {
    const R = require('../models/WhatsAppReminder'), C = require('../models/WhatsAppContact');
    assert.ok(R.schema.indexes().some(([keys, options]) => keys.dedupeKey === 1 && options.unique));
    assert.ok(C.schema.indexes().some(([keys, options]) => keys.user === 1 && keys.customer === 1 && options.unique));
});
test('scheduler respects global disable and enabled weekly slot', async () => {
    let sends = 0, scans = 0;
    const setting = { ...settings(), user: USER };
    const inv = invoice();
    const deps = { Settings: { find: async () => { scans++; return [setting]; } }, User: { exists: async () => true }, Invoice: { find: () => ({ sort() { return this; }, cursor() { return { async *[Symbol.asyncIterator]() { yield inv; }, close: async () => { } }; } }) }, Reminder: { exists: async () => false }, reconcile: async () => { }, attempt: async (user, id, source) => { assert.equal(user, USER); assert.equal(id, ID); assert.equal(source, 'weekly'); sends++; return { reminder: {} }; }, getConfig: () => ({ ...config, schedulerEnabled: false }) };
    await createScheduler(deps).tick(NOW);
    assert.equal(scans, 0);
    deps.getConfig = () => ({ ...config, schedulerEnabled: true });
    await createScheduler(deps).tick(NOW);
    assert.equal(sends, 1);
    await createScheduler(deps).tick(new Date('2026-11-29T04:30:00Z'));
    assert.equal(sends, 1);
    deps.Reminder.exists = async () => true;
    await createScheduler(deps).tick(NOW);
    assert.equal(sends, 1);
});
test('read-only connection check validates account phone and approved five-parameter template with mocks', async () => {
    const { checkConnection } = require('../services/whatsappService');
    let calls = 0;
    const result = await checkConnection({ config: { ...config, missing: [] }, fetchImpl: async () => ({ ok: true, json: async () => ++calls === 1 ? { data: [{ id: '123' }] } : { data: [{ name: config.templateName, language: 'en', status: 'APPROVED', parameter_format: 'POSITIONAL', components: [{ type: 'BODY', text: 'Hello {{1}}, {{2}}, invoice {{3}}, {{4}}, due {{5}}' }] }] } }) });
    assert.equal(result.connectionStatus, 'verified-configuration');
    assert.equal(calls, 2);
    await assert.rejects(() => checkConnection({ config: { ...config, mode: 'dry-run' }, fetchImpl: async () => assert.fail('Dry-run network') }), e => e.code === 'DRY_RUN');
});
test('invalid settings and malformed invoice IDs fail before database writes', async () => {
    const c = require('../controllers/whatsappController');
    const response = () => ({ code: 0, status(n) { this.code = n; return this; }, json(body) { this.body = body; } });
    const a = response();
    await c.saveSettings({ body: { businessName: 'Test', weeklyEnabled: true, weekday: 6, reminderTime: '19:00', businessStart: '09:00', businessEnd: '18:00' }, user: { id: USER } }, a);
    assert.equal(a.code, 400);
    const b = response();
    await c.sendReminder({ params: { invoiceId: 'invalid' }, user: { id: USER } }, b);
    assert.equal(b.code, 400);
});
test('consent endpoint rejects customer outside owned invoices', async (t) => {
    const Invoice = require('../models/Invoice');
    t.mock.method(Invoice, 'findOne', q => { assert.equal(q.user, USER); assert.equal(q.customer, CUSTOMER); return query(null); });
    const c = require('../controllers/whatsappController');
    let code;
    await c.consent({ params: { customerId: CUSTOMER }, user: { id: USER }, body: { optedIn: true, consentSource: 'Test' } }, { status(n) { code = n; return this; }, json() { } });
    assert.equal(code, 404);
});

test('confirmed delivery webhook wins over a simultaneous transport timeout', async () => {
    const h = harness({onSend:async(record)=>{record.status='delivered';record.outcome='accepted';},sendError:new WhatsAppError('DELIVERY_UNCERTAIN','Timeout',true)});
    const result = await h.service.attempt(USER,ID);
    assert.equal(result.ok,true);
    assert.equal(result.reminder.status,'delivered');
});
