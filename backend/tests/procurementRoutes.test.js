const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createModuleRouter } = require('../procurement/moduleRoutes');
const { ProcurementError } = require('../procurement/validation');
async function withServer(service, work) {
    const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.procurementOwnerId = 'a'.repeat(24); next(); }); app.use(createModuleRouter({ service }));
    const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    try { await work(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
test('API errors sanitize raw storage exceptions and retain actionable domain errors', async () => {
    for (const [error, expected] of [[new Error('PRIVATE_DATABASE_URI_AND_PASSWORD'), 503], [new ProcurementError('INVALID_NUMBER', 'Safe validation message'), 400], [Object.assign(new Error('PRIVATE_DUPLICATE_VALUE'), { code: 11000 }), 409]]) {
        await withServer({ generate: async () => { throw error; } }, async base => { const response = await fetch(base + '/forecasts/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(response.status, expected); assert.ok(!(await response.text()).includes('PRIVATE_')); assert.equal(response.headers.get('cache-control'), 'no-store'); });
    }
});
test('owner write concurrency is bounded and lock released after completion', async () => {
    let release, entered;
    const enteredPromise = new Promise(resolve => { entered = resolve; });
    const wait = new Promise(resolve => { release = resolve; });
    let count = 0;
    await withServer({ generate: async owner => { count++; entered(); await wait; return { owner }; } }, async base => {
        const send = () => fetch(base + '/forecasts/generate', { method: 'POST' });
        const first = send(); await enteredPromise;
        assert.equal((await send()).status, 429); release(); assert.equal((await first).status, 201);
        assert.equal((await send()).status, 201); assert.equal(count, 2);
    });
});
test('mutations reject query owner injection before service invocation', async () => { let called = false; await withServer({ generate: async () => { called = true; } }, async base => { const response = await fetch(base + '/forecasts/generate?user=foreign', { method: 'POST' }); assert.equal(response.status, 400); assert.equal(called, false); }); });
