const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const Invoice = require('../models/Invoice');
const Ledger = require('../models/Ledger');
const routes = require('../routes/invoiceRoutes');
const SalesReturn = require('../models/SalesReturn');
const original = { find: Invoice.find, findOne: Invoice.findOne, ledger: Ledger.create };
afterEach(() => { Invoice.find = original.find; Invoice.findOne = original.findOne; Ledger.create = original.ledger; });
require('node:test').beforeEach(t => {
  t.mock.method(SalesReturn, 'find', () => ({ session: () => ({ lean: async () => [] }) }));
});
async function withServer(work) {
  const app = express(); app.use(express.json()); app.use('/invoices', routes);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const secret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'invoice-history-test-secret';
  const token = jwt.sign({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }, process.env.JWT_SECRET);
  try { await work(`http://127.0.0.1:${server.address().port}/invoices`, { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }); }
  finally { if (secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = secret; server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
test('invoice list, details, creation and payments require authentication', async () => {
  await withServer(async base => {
    for (const [path, method] of [['', 'GET'], ['/foreign', 'GET'], ['', 'POST'], ['/foreign/payment', 'POST']]) {
      assert.equal((await fetch(base + path, { method })).status, 401);
    }
    assert.equal((await fetch(base, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  });
});
test('history is scoped to authenticated owner and retains the existing response shape', async () => {
  Invoice.find = filter => {
    assert.deepEqual(filter, { user: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
    return { populate: field => { assert.equal(field.path, 'customer'); assert.ok(field.match); return { sort: sort => { assert.deepEqual(sort, { createdAt: -1 }); return { lean: async () => [{ _id: 'own', user: 'aaaaaaaaaaaaaaaaaaaaaaaa', grandTotal: 100, paymentStatus: 'PAID', payments: [{amount: 25}] }] }; } }; } };
  };
  await withServer(async (base, headers) => {
    const response = await fetch(base + '?user=owner-b', { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.count, 1);
    assert.equal(body.invoices[0]._id, 'own');
    assert.equal(body.invoices[0].balanceAmount, 75);
    assert.equal(body.invoices[0].paymentStatus, 'PARTIAL');
  });
});
test('details and payment attempts cannot access a different owner invoice', async () => {
  Invoice.findOne = filter => {
    assert.deepEqual(filter, { _id: 'foreign', user: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
    return { populate: () => ({ lean: async () => null }), then: resolve => resolve(null) };
  };
  await withServer(async (base, headers) => {
    assert.equal((await fetch(base + '/foreign', { headers })).status, 404);
    assert.equal((await fetch(base + '/foreign/payment', { method: 'POST', headers, body: JSON.stringify({ amount: 10, method: 'cash' }) })).status, 404);
  });
});
test('owner can view saved invoice without mutating payments or ledger', async () => {
  const invoice = { _id: 'own', invoiceNumber: '1/2026', grandTotal: 118, paidAmount: 18, balanceAmount: 100, paymentStatus: 'PARTIAL', payments: [] };
  Invoice.findOne = filter => {
    assert.deepEqual(filter, { _id: 'own', user: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
    return { populate: () => ({ lean: async () => invoice }) };
  };
  Ledger.create = async () => { assert.fail('Reading an invoice must not create ledger entries'); };
  await withServer(async (base, headers) => {
    const response = await fetch(base + '/own', { headers });
    assert.equal(response.status, 200); assert.deepEqual((await response.json()).invoice, { ...invoice, totalPaymentsReceived: 0, advanceApplied: 0, settlementAdjustment: 0, returnAdjustment: 0 });
  });
});
