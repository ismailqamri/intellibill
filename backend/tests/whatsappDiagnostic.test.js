const { test } = require('node:test');
const assert = require('node:assert/strict');
const { diagnosePhoneNumber, safeText } = require('../services/whatsappDiagnosticService');
const TOKEN = 'EAA_DIAGNOSTIC_FIXTURE_ONLY_1234567890';
const ENV = { WHATSAPP_ACCESS_TOKEN: TOKEN, WHATSAPP_PHONE_NUMBER_ID: '123456789', WHATSAPP_API_VERSION: 'v27.0' };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
test('configured diagnostic makes one authenticated GET to phone details only', async () => {
    let calls = 0;
    const result = await diagnosePhoneNumber({ env: ENV, fetchImpl: async (url, options) => {
            calls++;
            assert.equal(url, 'https://graph.facebook.com/v27.0/123456789?fields=id,display_phone_number,verified_name');
            assert.equal(options.method, 'GET');
            assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`);
            assert.equal(options.body, undefined);
            assert.equal(options.redirect, 'error');
            assert.equal(url.includes(TOKEN), false);
            return response({ id: '123456789', display_phone_number: '+91 98765 43210', verified_name: 'Fixture Business', access_token: TOKEN, extra: { secret: TOKEN } });
        } });
    assert.equal(calls, 1);
    assert.equal(result.authentication, 'succeeded');
    assert.equal(result.phoneAccessible, true);
    assert.equal(result.phoneNumberId, '123456789');
    assert.equal(result.returnedPhoneNumberId, '123456789');
    assert.equal(result.displayPhoneNumber, '+91 98765 43210');
    assert.equal(result.verifiedName, 'Fixture Business');
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
});
test('missing token and phone ID do not make a request or label the token invalid', async () => {
    let calls = 0;
    const result = await diagnosePhoneNumber({ env: {}, fetchImpl: async () => { calls++; } });
    assert.equal(calls, 0);
    assert.equal(result.requestMade, false);
    assert.equal(result.authentication, 'unverified');
    assert.equal(result.phoneAccessible, null);
    assert.equal(result.error.code, 'CONFIGURATION_MISSING');
    assert.ok(result.error.message.includes('WHATSAPP_ACCESS_TOKEN'));
    assert.ok(result.error.message.includes('WHATSAPP_PHONE_NUMBER_ID'));
});
test('missing just one required value stops the request', async () => {
    for (const env of [{ WHATSAPP_ACCESS_TOKEN: TOKEN }, { WHATSAPP_PHONE_NUMBER_ID: '123456789' }]) {
        const r = await diagnosePhoneNumber({ env, fetchImpl: async () => assert.fail('No request allowed') });
        assert.equal(r.requestMade, false);
        assert.equal(r.error.code, 'CONFIGURATION_MISSING');
    }
});
test('invalid ID/version/header values are rejected without exposing them', async () => {
    for (const env of [{ ...ENV, WHATSAPP_PHONE_NUMBER_ID: '../messages' }, { ...ENV, WHATSAPP_API_VERSION: '../../messages' }, { ...ENV, WHATSAPP_ACCESS_TOKEN: 'TOKEN\nINJECTION' }, { ...ENV, WHATSAPP_ACCESS_TOKEN: '123456789' }]) {
        const r = await diagnosePhoneNumber({ env, fetchImpl: async () => assert.fail('No network') });
        assert.equal(r.error.code, 'CONFIGURATION_INVALID');
        assert.equal(r.requestMade, false);
        assert.equal(JSON.stringify(r).includes(env.WHATSAPP_ACCESS_TOKEN), false);
    }
});
test('OAuth error 190 reports authentication failure with sanitized code/message/subcode', async () => {
    const r = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({ error: { code: 190, error_subcode: 463, message: `Token ${TOKEN} expired; Authorization: Bearer ${TOKEN}` } }, 400) });
    assert.equal(r.authentication, 'failed');
    assert.equal(r.phoneAccessible, false);
    assert.equal(r.error.code, '190');
    assert.equal(r.error.subcode, '463');
    assert.ok(r.error.message.includes('expired'));
    assert.equal(JSON.stringify(r).includes(TOKEN), false);
});
test('permission or missing-object errors do not assert that the token is invalid or valid', async () => {
    const r = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({ error: { code: 100, message: 'Unsupported get request. Object is missing or permission is required.' } }, 400) });
    assert.equal(r.authentication, 'unverified');
    assert.equal(r.phoneAccessible, false);
    assert.equal(r.error.code, '100');
    assert.ok(r.error.message.includes('permission'));
});
test('account lock error is reported without enabling or retrying messaging', async () => {
    let calls = 0;
    const env = { ...ENV, WHATSAPP_MODE: 'dry-run', WHATSAPP_SENDING_ENABLED: 'false', WHATSAPP_SCHEDULER_ENABLED: 'false', WHATSAPP_INVOICE_SENDING_ENABLED: 'false' };
    const before = { ...env };
    const r = await diagnosePhoneNumber({ env, fetchImpl: async () => { calls++; return response({ error: { code: 131031, message: 'Business Account locked' } }, 403); } });
    assert.equal(r.error.code, '131031');
    assert.equal(r.error.message, 'Business Account locked');
    assert.equal(r.authentication, 'unverified');
    assert.deepEqual(env, before);
    assert.equal(calls, 1);
});
test('dry-run and disabled send settings do not block this explicit read-only GET', async () => {
    const r = await diagnosePhoneNumber({ env: { ...ENV, WHATSAPP_MODE: 'dry-run', WHATSAPP_INVOICE_MODE: 'dry-run' }, fetchImpl: async () => response({ id: '123456789' }) });
    assert.equal(r.authentication, 'succeeded');
    assert.equal(r.displayPhoneNumber, null);
    assert.equal(r.verifiedName, null);
});
test('timeout/network exceptions never echo exception text or credentials', async () => {
    const r = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => { throw Error(`Bearer ${TOKEN}`); } });
    assert.equal(r.error.code, 'REQUEST_FAILED');
    assert.equal(r.authentication, 'unverified');
    assert.equal(r.phoneAccessible, null);
    assert.equal(JSON.stringify(r).includes(TOKEN), false);
});
test('unreadable response and mismatched IDs remain unverified', async () => {
    const unreadable = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw Error(TOKEN); } }) });
    assert.equal(unreadable.error.code, 'REQUEST_FAILED');
    assert.equal(JSON.stringify(unreadable).includes(TOKEN), false);
    const mismatch = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({ id: '987' }) });
    assert.equal(mismatch.error.code, 'UNEXPECTED_RESPONSE');
    assert.equal(mismatch.authentication, 'unverified');
});
test('messages, names and phone values redact secrets and control characters', async () => {
    const text = safeText(`${TOKEN} ${encodeURIComponent(TOKEN)} ${Buffer.from(TOKEN).toString('base64')}\nBearer another_token access_token=secretvalue`, TOKEN);
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes('another_token'), false);
    assert.equal(text.includes('secretvalue'), false);
    assert.equal(text.includes('\n'), false);
    const result = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({ id: '123456789', verified_name: TOKEN, display_phone_number: TOKEN }) });
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
});
test('unexpected error structures are not serialized back to the user', async () => {
    const result = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({ error: { code: TOKEN, message: { secret: TOKEN }, error_subcode: TOKEN } }, 400) });
    assert.equal(result.error.code, 'HTTP_400');
    assert.equal(result.error.subcode, null);
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
});
test('HTTP 401 rejects authentication even without a JSON Meta error', async () => {
    const r = await diagnosePhoneNumber({ env: ENV, fetchImpl: async () => response({}, 401) });
    assert.equal(r.authentication, 'failed');
    assert.equal(r.error.code, 'HTTP_401');
});
test('default API version is used only when no explicit version is supplied', async () => {
    const { WHATSAPP_API_VERSION, ...env } = ENV;
    let url;
    const r = await diagnosePhoneNumber({ env, fetchImpl: async (value) => { url = value; return response({ id: '123456789' }); } });
    assert.ok(url.includes('/v27.0/'));
    assert.equal(r.apiVersion, 'v27.0');
});
test('web endpoint enforces JWT, configured owner, existing user and rate limit', async () => {
    const express = require('express'), jwt = require('jsonwebtoken');
    const { createDiagnosticRouter } = require('../routes/whatsappDiagnosticRoutes');
    const owner = '507f1f77bcf86cd799439011', other = '507f1f77bcf86cd799439012';
    const before = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'DIAGNOSTIC_TEST_SECRET_ONLY';
    let calls = 0;
    const env = { ...ENV, WHATSAPP_OWNER_ID: owner };
    const app = express();
    app.use('/diagnostic', createDiagnosticRouter({ env, userExists: async () => true, diagnose: async () => { calls++; return { authentication: 'succeeded', phoneAccessible: true, phoneNumberId: '123456789' }; } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(r => server.once('listening', r));
    const url = `http://127.0.0.1:${server.address().port}/diagnostic/phone-number`;
    const headers = id => ({ Authorization: `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '5m' })}` });
    try {
        assert.equal((await fetch(url, { method: 'POST' })).status, 401);
        assert.equal((await fetch(url, { method: 'POST', headers: headers(other) })).status, 403);
        assert.equal(calls, 0);
        const good = await fetch(url, { method: 'POST', headers: headers(owner) });
        assert.equal(good.status, 200);
        assert.equal(good.headers.get('cache-control'), 'no-store');
        assert.equal((await good.json()).authentication, 'succeeded');
        assert.equal((await fetch(url, { method: 'POST', headers: headers(owner) })).status, 200);
        assert.equal((await fetch(url, { method: 'POST', headers: headers(owner) })).status, 429);
        assert.equal(calls, 2);
    }
    finally {
        server.closeAllConnections();
        await new Promise(r => server.close(r));
        if (before === undefined)
            delete process.env.JWT_SECRET;
        else
            process.env.JWT_SECRET = before;
    }
});
