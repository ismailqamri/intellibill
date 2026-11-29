const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const uri = process.env.WHATSAPP_TEST_MONGODB_URI;
// This suite never loads .env, never connects to the application database, and never calls Meta.
// It runs only against the disposable, dedicated local test database below.
test('isolated MongoDB: ownership, unique dispatch claims, consent, webhook persistence and payment stop', { skip: !uri }, async () => {
    assert.equal(uri, 'mongodb://127.0.0.1:27139/intellibill_whatsapp_test');
    const User = require('../models/User'), Customer = require('../models/Customer'), Invoice = require('../models/Invoice');
    const Settings = require('../models/WhatsAppSettings'), Contact = require('../models/WhatsAppContact'), Reminder = require('../models/WhatsAppReminder'), Event = require('../models/WhatsAppWebhookEvent');
    const { createReminderService } = require('../services/whatsappReminderService');
    const { createWebhookService } = require('../services/whatsappWebhookService');
    const now = new Date('2026-11-28T04:30:00Z');
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    try {
        await mongoose.connection.dropDatabase();
        await Promise.all([User, Customer, Invoice, Settings, Contact, Reminder, Event].map(m => m.init()));
        const user = await User.create({ name: 'Reminder integration test', email: 'reminder-test@example.invalid', password: 'TEST_ONLY' });
        const other = await User.create({ name: 'Other test owner', email: 'other-test@example.invalid', password: 'TEST_ONLY' });
        const customer = await Customer.create({ name: 'Local test customer', phone: '9876543210', whatsappNumber: '9876543210' });
        await Settings.create({ user: user._id, businessName: 'Local test business', weeklyEnabled: true });
        await Contact.create({ user: user._id, customer: customer._id, recipient: '919876543210', optedIn: true, consentAt: now, consentSource: 'TEST FIXTURE ONLY' });
        const invoice = await Invoice.create({ user: user._id, invoiceNumber: 'TEST-1', customer: customer._id, items: [{ product: new mongoose.Types.ObjectId(), productName: 'Test item', quantity: 1, rate: 500, gstRate: 0, amount: 500 }], taxableAmount: 500, totalTax: 0, grandTotal: 500, balanceAmount: 500, paymentStatus: 'PARTIAL', paidAmount: 0 });
        const config = { mode: 'test', sendingEnabled: true, ownerId: String(user._id), phoneNumberId: '123', businessAccountId: '456', templateName: 'test_template', templateLanguage: 'en', testRecipients: ['919876543210'] };
        let calls = 0;
        const service = createReminderService({ getConfig: () => config, now: () => now, sendTemplate: async () => { calls++; return { simulated: false, messageId: 'wamid.LOCAL_DATABASE_TEST_ONLY' }; } });
        const result = await Promise.all([service.attempt(String(user._id), String(invoice._id)), service.attempt(String(user._id), String(invoice._id), 'weekly')]);
        assert.equal(calls, 1);
        assert.equal(result.filter(r => r.ok).length, 1);
        assert.ok(result.some(r => r.code === 'DUPLICATE_REMINDER'));
        assert.equal(await Reminder.countDocuments({ outcome: 'accepted' }), 1);
        const saved = await Reminder.findOne({ outcome: 'accepted' }).lean();
        assert.equal(saved.outstandingAmount, 500);
        assert.equal(saved.status, 'queued');
        assert.equal(saved.template.parameters[0], customer.name);
        await assert.rejects(() => service.attempt(String(other._id), String(invoice._id)), e => e.code === 'NOT_FOUND');
        const webhooks = createWebhookService();
        const payload = { object: 'whatsapp_business_account', entry: [{ id: '456', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' }, statuses: [{ id: saved.messageId, recipient_id: '919876543210', status: 'read', timestamp: String(Math.floor(now.getTime() / 1000)), biz_opaque_callback_data: String(saved._id) }] } }] }] };
        await webhooks.handle(payload, config);
        await webhooks.handle(payload, config);
        assert.equal(await Event.countDocuments(), 1);
        assert.equal((await Reminder.findById(saved._id)).status, 'read');
        payload.entry[0].changes[0].value.statuses[0].status = 'sent';
        await webhooks.handle(payload, config);
        assert.equal((await Reminder.findById(saved._id)).status, 'read');
        await Invoice.updateOne({ _id: invoice._id }, { $set: { balanceAmount: 0, paymentStatus: 'PAID' } });
        const paid = await service.attempt(String(user._id), String(invoice._id));
        assert.equal(paid.code, 'INVOICE_PAID');
        assert.equal(calls, 1);
        await Invoice.updateOne({ _id: invoice._id }, { $set: { balanceAmount: 100, paymentStatus: 'PARTIAL' } });
        await Contact.updateOne({ user: user._id, customer: customer._id }, { $set: { optedIn: false, optedOutAt: now } });
        const optedOut = await service.attempt(String(user._id), String(invoice._id));
        assert.equal(optedOut.code, 'CONSENT_REQUIRED');
        assert.equal(calls, 1);
        const doc = await Reminder.findOne({ outcome: 'accepted' }).lean();
        assert.equal('accessToken' in doc, false);
        // Exercise actual Express routes and JWT/signature middleware against the isolated DB.
        // The only outbound HTTP here is localhost; dry-run forbids Meta calls.
        const envBefore = {};
        const testEnv = {JWT_SECRET:'LOCAL_TEST_SECRET_ONLY',WHATSAPP_MODE:'dry-run',WHATSAPP_SENDING_ENABLED:'false',WHATSAPP_SCHEDULER_ENABLED:'false',WHATSAPP_VERIFY_TOKEN:'LOCAL_VERIFY_ONLY',WHATSAPP_APP_SECRET:'LOCAL_APP_SECRET_ONLY',WHATSAPP_PHONE_NUMBER_ID:'123',WHATSAPP_BUSINESS_ACCOUNT_ID:'456',WHATSAPP_OWNER_ID:String(user._id)};
        for (const [key,value] of Object.entries(testEnv)) {envBefore[key]=process.env[key];process.env[key]=value;}
        const express=require('express'),jwt=require('jsonwebtoken'),crypto=require('node:crypto');
        const routes=require('../routes/whatsappRoutes');
        const app=express();
        app.use('/api/whatsapp/webhook',routes.webhookRouter);
        app.use(express.json());app.use('/api/whatsapp',routes.router);
        const server=app.listen(0,'127.0.0.1');
        await new Promise(resolve=>server.once('listening',resolve));
        const base=`http://127.0.0.1:${server.address().port}/api/whatsapp`;
        const token=jwt.sign({id:String(user._id)},testEnv.JWT_SECRET,{expiresIn:'5m'});
        const otherToken=jwt.sign({id:String(other._id)},testEnv.JWT_SECRET,{expiresIn:'5m'});
        const headers={Authorization:`Bearer ${token}`,'Content-Type':'application/json'};
        try {
            assert.equal((await fetch(`${base}/status`)).status,401);
            const owned=await fetch(`${base}/invoices`,{headers});assert.equal(owned.status,200);assert.equal((await owned.json()).total,1);
            const foreign=await fetch(`${base}/invoices`,{headers:{Authorization:`Bearer ${otherToken}`}});assert.equal((await foreign.json()).total,0);
            const deniedConsent=await fetch(`${base}/customers/${customer._id}/consent`,{method:'PUT',headers:{Authorization:`Bearer ${otherToken}`,'Content-Type':'application/json'},body:JSON.stringify({optedIn:true,consentSource:'Fixture'})});assert.equal(deniedConsent.status,404);
            const consent=await fetch(`${base}/customers/${customer._id}/consent`,{method:'PUT',headers,body:JSON.stringify({optedIn:true,consentSource:'LOCAL HTTP TEST FIXTURE ONLY'})});assert.equal(consent.status,200);
            const settingsUpdate=await fetch(`${base}/settings`,{method:'PUT',headers,body:JSON.stringify({businessName:'Local HTTP test',weeklyEnabled:false,weekday:6,reminderTime:'10:00',businessStart:'00:00',businessEnd:'23:59',timezone:'Asia/Kolkata'})});assert.equal(settingsUpdate.status,200);
            const sent=await fetch(`${base}/invoices/${invoice._id}/remind`,{method:'POST',headers,body:'{}'});assert.equal(sent.status,200);const result=await sent.json();assert.equal(result.simulated,true);assert.equal(result.reminder.outcome,'simulated');assert.equal(result.reminder.messageId,undefined);
            const duplicate=await fetch(`${base}/invoices/${invoice._id}/remind`,{method:'POST',headers,body:'{}'});assert.equal(duplicate.status,409);
            const foreignHistory=await fetch(`${base}/history`,{headers:{Authorization:`Bearer ${otherToken}`}});assert.equal((await foreignHistory.json()).total,0);
            const verification=await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=LOCAL_VERIFY_ONLY&hub.challenge=1234`);assert.equal(verification.status,200);assert.equal(await verification.text(),'1234');
            assert.equal((await fetch(`${base}/webhook`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
            const raw=JSON.stringify(payload);const signature='sha256='+crypto.createHmac('sha256',testEnv.WHATSAPP_APP_SECRET).update(raw).digest('hex');
            const event=await fetch(`${base}/webhook`,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':signature},body:raw});assert.equal(event.status,200);
        } finally {
            server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
            for (const [key,value] of Object.entries(envBefore)) {if(value===undefined)delete process.env[key];else process.env[key]=value;}
        }

    }
    finally {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    }
});
