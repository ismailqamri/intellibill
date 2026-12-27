const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const uri = process.env.WHATSAPP_INVOICE_TEST_MONGODB_URI;
test('isolated MongoDB/HTTP: automatic PDF queue, private attachment, manual dedupe and shared webhook compatibility', { skip: !uri }, async () => {
    assert.equal(uri, 'mongodb://127.0.0.1:27140/intellibill_invoice_delivery_test');
    const User = require('../models/User'), Customer = require('../models/Customer'), Invoice = require('../models/Invoice'), Product = require('../models/Product'), Company = require('../models/CompanySettings');
    const Consent = require('../models/WhatsAppInvoiceConsent'), Delivery = require('../models/WhatsAppInvoiceDelivery'), Event = require('../models/WhatsAppInvoiceDeliveryEvent');
    const Reminder = require('../models/WhatsAppReminder'), ReminderEvent = require('../models/WhatsAppWebhookEvent');
    const envBefore = {}, testEnv = { JWT_SECRET: 'LOCAL_INVOICE_TEST_ONLY', WHATSAPP_INVOICE_MODE: 'dry-run', WHATSAPP_INVOICE_SENDING_ENABLED: 'false', WHATSAPP_MODE: 'dry-run', WHATSAPP_SENDING_ENABLED: 'false', WHATSAPP_VERIFY_TOKEN: 'LOCAL_VERIFY_ONLY', WHATSAPP_APP_SECRET: 'LOCAL_APP_SECRET_ONLY', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_BUSINESS_ACCOUNT_ID: '456' };
    for (const [key, value] of Object.entries(testEnv)) {
        envBefore[key] = process.env[key];
        process.env[key] = value;
    }
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    let server;
    try {
        await mongoose.connection.dropDatabase();
        await Promise.all([User, Customer, Invoice, Product, Company, Consent, Delivery, Event, Reminder, ReminderEvent].map(async (m) => { await m.init(); await m.createIndexes(); }));
        const user = await User.create({ name: 'Invoice test owner', email: 'invoice@example.invalid', password: 'TEST_ONLY' }), other = await User.create({ name: 'Other', email: 'other@example.invalid', password: 'TEST_ONLY' });
        envBefore.WHATSAPP_OWNER_ID = process.env.WHATSAPP_OWNER_ID;
        process.env.WHATSAPP_OWNER_ID = String(user._id);
        const customer = await Customer.create({ name: 'PDF Buyer', phone: '9876543210', whatsappNumber: '9876543210', gstNumber: '29AAAAA0000A1Z5' });
        const product = await Product.create({ name: 'Soap', category: 'Test', price: 30, stock: 5, gstRate: 5, user: user._id });
        await Company.create({ companyName: 'PDF Test Business', currentInvoiceNumber: 1, financialYear: '2026-27' });
        await Consent.create({ user: user._id, customer: customer._id, recipient: '919876543210', optedIn: true, consentAt: new Date(), consentSource: 'INTEGRATION FIXTURE ONLY' });
        const express = require('express'), jwt = require('jsonwebtoken'), crypto = require('node:crypto');
        const routes = require('../routes/whatsappInvoiceDeliveryRoutes'), app = express();
        app.use('/api/whatsapp-invoice-delivery/webhook', routes.webhookRouter);
        app.use(express.json());
        app.use('/api/whatsapp-invoice-delivery', routes.router);
        app.use('/api/invoices', require('../routes/invoiceRoutes'));
        server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        const base = `http://127.0.0.1:${server.address().port}`;
        const headers = { Authorization: `Bearer ${jwt.sign({ id: String(user._id) }, testEnv.JWT_SECRET, { expiresIn: '5m' })}`, 'Content-Type': 'application/json' };
        const otherHeaders = { Authorization: `Bearer ${jwt.sign({ id: String(other._id) }, testEnv.JWT_SECRET, { expiresIn: '5m' })}`, 'Content-Type': 'application/json' };
        const sale = await fetch(`${base}/api/invoices`, { method: 'POST', headers, body: JSON.stringify({ customerId: String(customer._id), items: [{ productId: String(product._id), quantity: 1 }], paidAmount: 30, paymentMethod: 'cash' }) });
        assert.equal(sale.status, 201);
        const saved = await sale.json();
        assert.equal(saved.invoice.paymentStatus, 'PAID');
        assert.equal(saved.invoiceDelivery.queued, true);
        const id = saved.invoice._id, path = `${base}/api/whatsapp-invoice-delivery/invoices/${id}`;
        assert.equal((await fetch(path)).status, 401);
        assert.equal((await fetch(path, { headers: otherHeaders })).status, 404);
        const duplicate = await fetch(`${path}/send`, { method: 'POST', headers, body: '{}' });
        assert.equal(duplicate.status, 409);
        // Dispatch uses the real shared renderer and real MongoDB, with the real default dry-run transport.
        await require('../services/whatsappInvoiceDeliveryWorker').createInvoiceDeliveryWorker().tick();
        const detail = await (await fetch(path, { headers })).json();
        const job = detail.deliveries[0];
        assert.equal(job.outcome, 'simulated');
        assert.equal(job.status, 'queued');
        assert.equal(job.messageId, undefined);
        assert.equal(job.pdf, undefined);
        const pdf = await fetch(`${path}/deliveries/${job._id}/pdf`, { headers });
        assert.equal(pdf.status, 200);
        assert.ok(pdf.headers.get('content-type').includes('application/pdf'));
        const bytes = Buffer.from(await pdf.arrayBuffer());
        assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
        assert.ok(bytes.toString('latin1').includes('PDF Buyer'));
        assert.equal((await fetch(`${path}/deliveries/${job._id}/pdf`, { headers: otherHeaders })).status, 404);
        assert.equal((await Product.findById(product._id)).stock, 4);
        assert.equal((await Invoice.findById(id)).grandTotal, 30);
        const readback = await Delivery.findById(job._id).select('+pdf');
        assert.equal(require('node:crypto').createHash('sha256').update(readback.pdf).digest('hex'), job.pdfSha256);
        // Explicitly labelled local webhook fixtures. No real live sends are involved.
        await Delivery.updateOne({ _id: job._id }, { $set: { mode: 'test', outcome: 'accepted', messageId: 'wamid.INVOICE_LOCAL_FIXTURE', phoneNumberId: '123', businessAccountId: '456' } });
        const reminder = await Reminder.create({ user: user._id, invoice: id, customer: customer._id, recipient: '919876543210', mode: 'test', source: 'manual', messageId: 'wamid.REMINDER_LOCAL_FIXTURE', phoneNumberId: '123', businessAccountId: '456', dispatchStartedAt: new Date(), outcome: 'accepted' });
        const payload = { object: 'whatsapp_business_account', entry: [{ id: '456', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' }, statuses: [{ id: 'wamid.INVOICE_LOCAL_FIXTURE', recipient_id: '919876543210', status: 'read', timestamp: '1795950000', biz_opaque_callback_data: `invoice:${job._id}` }, { id: 'wamid.REMINDER_LOCAL_FIXTURE', recipient_id: '919876543210', status: 'delivered', timestamp: '1795950000', biz_opaque_callback_data: String(reminder._id) }] } }] }] };
        const raw = JSON.stringify(payload), signature = 'sha256=' + crypto.createHmac('sha256', testEnv.WHATSAPP_APP_SECRET).update(raw).digest('hex'), webhook = `${base}/api/whatsapp-invoice-delivery/webhook`;
        assert.equal((await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw })).status, 401);
        for (let i = 0; i < 2; i++)
            assert.equal((await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, body: raw })).status, 200);
        assert.equal((await Delivery.findById(job._id)).status, 'read');
        assert.equal((await Reminder.findById(reminder._id)).status, 'delivered');
        assert.equal(await Event.countDocuments(), 1);
        assert.equal(await ReminderEvent.countDocuments(), 1);
        const verification = await fetch(`${webhook}?hub.mode=subscribe&hub.verify_token=LOCAL_VERIFY_ONLY&hub.challenge=4321`);
        assert.equal(verification.status, 200);
        assert.equal(await verification.text(), '4321');
        const raceInvoice = await Invoice.create({ user: user._id, invoiceNumber: 'RACE-INVOICE', customer: customer._id, items: [{ product: product._id, productName: 'Soap', quantity: 1, rate: 30, gstRate: 5, amount: 30 }], taxableAmount: 28.57, totalTax: 1.43, grandTotal: 30, balanceAmount: 0, paymentStatus: 'PAID' });
        const race = await Promise.all([require('../services/whatsappInvoiceDeliveryService').enqueue(String(user._id), String(raceInvoice._id), 'automatic'), require('../services/whatsappInvoiceDeliveryService').enqueue(String(user._id), String(raceInvoice._id), 'manual')]);
        assert.equal(race.filter(result => result.queued).length, 1);
        assert.equal(race.find(result => !result.queued).code, 'DUPLICATE_DELIVERY');
        const optout = await fetch(`${path}/consent`, { method: 'PUT', headers, body: JSON.stringify({ optedIn: false }) });
        assert.equal(optout.status, 200);
        const blocked = await fetch(`${path}/send`, { method: 'POST', headers, body: '{}' });
        assert.equal(blocked.status, 422);
    }
    finally {
        if (server) {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        for (const [key, value] of Object.entries(envBefore)) {
            if (value === undefined)
                delete process.env[key];
            else
                process.env[key] = value;
        }
    }
});
