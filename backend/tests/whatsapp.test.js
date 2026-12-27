const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { getWhatsAppConfig } = require('../config/whatsapp');
const { normalizeIndianNumber, weekKey, weeklySlot, inBusinessHours, signatureValid } = require('../utils/whatsapp');

const USER = '507f1f77bcf86cd799439011', OTHER = '507f1f77bcf86cd799439012';
const NOW = new Date('2026-11-28T04:30:00Z');
const settings = { timezone: 'Asia/Kolkata', weekday: 6, reminderTime: '10:00', businessStart: '09:00', businessEnd: '18:00' };

test('Indian mobile normalization accepts local, +91 and leading zero formats', () => {
    for (const number of ['9876543210', '+91 98765-43210', '09876543210', '919876543210'])
        assert.equal(normalizeIndianNumber(number), '919876543210');
});

test('invalid, non-Indian, extension and missing numbers are rejected', () => {
    for (const number of [undefined, null, '', '123', '+1 2025551234', '9999999999999', '9876543210 ext 2', '5123456789'])
        assert.equal(normalizeIndianNumber(number), null);
});

test('business hours and weekly slot use IST, including UTC date boundaries', () => {
    assert.equal(weeklySlot(settings, NOW), true);
    assert.equal(weeklySlot(settings, new Date('2026-11-29T04:30:00Z')), false);
    assert.equal(inBusinessHours(settings, new Date('2026-11-28T12:30:00Z')), false); // 18:00 end excluded
    assert.equal(weekKey(new Date('2026-11-29T19:00:00Z')), '2026-11-30');
    assert.equal(weekKey(new Date('2026-11-29T18:00:00Z')), '2026-11-23');
});

test('test mode requires all configuration and a recipient allowlist', () => {
    const env = { WHATSAPP_MODE: 'test', WHATSAPP_SENDING_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_BUSINESS_ACCOUNT_ID: '456', WHATSAPP_API_VERSION: 'v27.0', WHATSAPP_TEMPLATE_NAME: 'test_template', WHATSAPP_TEMPLATE_LANGUAGE: 'en', WHATSAPP_APP_SECRET: 'test', WHATSAPP_VERIFY_TOKEN: 'test', WHATSAPP_OWNER_ID: USER };
    assert.equal(getWhatsAppConfig(env).sendingEnabled, false);
    assert.equal(getWhatsAppConfig({ ...env, WHATSAPP_TEST_RECIPIENTS: '+919876543210' }).sendingEnabled, true);
    assert.equal(getWhatsAppConfig({ ...env, WHATSAPP_TEST_RECIPIENTS: '919876543210', WHATSAPP_API_VERSION: '../../x' }).sendingEnabled, false);
});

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
