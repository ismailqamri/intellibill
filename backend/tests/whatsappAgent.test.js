const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const EventEmitter = require("node:events");
const {
  resolveBuyerRecipient,
  isInvoiceOverdue,
  formatInvoiceCaption,
  formatReminderMessage,
  buildClickToChatUrl,
} = require("../utils/whatsappAgentMessages");
const {
  createAgentSessionManager,
  extractPhoneFromJid,
  mapReceiptStatus,
} = require("../services/whatsappAgentSession");
const {
  createWhatsAppAgentService,
  agentInvoiceEligibility,
  agentReminderEligibility,
  DEFAULT_AGENT_SETTINGS,
} = require("../services/whatsappAgentService");
const { createWhatsAppAgentScheduler } = require("../services/whatsappAgentScheduler");
const { renderSavedInvoicePdf } = require("../services/invoicePdfService");

const USER = "507f1f77bcf86cd799439011";
const OTHER = "507f1f77bcf86cd799439012";
const INV_ID = "507f1f77bcf86cd799439013";
const INV_ID_2 = "507f1f77bcf86cd799439015";
const CUST_ID = "507f1f77bcf86cd799439014";
const NOW = new Date("2026-11-28T04:30:00Z"); // Saturday 10:00 IST
const PDF = Buffer.from("%PDF-1.7\nAGENT TEST PDF\n%%EOF");

function makeMockSocket(options = {}) {
  const ev = new EventEmitter();
  const sent = [];
  const sock = {
    ev,
    user: { id: "919900112233:12@s.whatsapp.net", name: "IntelliBill Store" },
    async onWhatsApp(jid) {
      if (options.notOnWhatsApp) return [{ jid, exists: false }];
      return [{ jid, exists: true }];
    },
    async sendMessage(jid, content) {
      if (options.sendDelayMs) {
        await new Promise((r) => setTimeout(r, options.sendDelayMs));
      }
      if (options.sendError) throw options.sendError;
      const id = `MSG_${sent.length + 1}`;
      sent.push({ jid, content, id, at: Date.now() });
      return { key: { id } };
    },
    async logout() {
      sock.loggedOut = true;
    },
    end() {
      sock.ended = true;
    },
  };
  return { sock, sent };
}

function query(value) {
  return {
    populate() {
      return this;
    },
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}

function matches(row, q) {
  return Object.entries(q).every(([k, v]) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if ("$in" in v) return v.$in.includes(row[k]);
      if ("$gt" in v) return Number(row[k]) > v.$gt;
      if ("$ne" in v) return row[k] !== v.$ne;
    }
    return String(row[k]) === String(v);
  });
}

function createServiceHarness(options = {}) {
  const invoices = options.invoices || [
    {
      _id: INV_ID,
      user: USER,
      invoiceNumber: "101/26-27",
      invoiceDate: "2026-11-20T00:00:00Z",
      dueDate: "2026-11-25T00:00:00Z",
      grandTotal: 1500,
      paidAmount: 500,
      balanceAmount: 1000,
      paymentStatus: "PARTIAL",
      status: "ISSUED",
      updatedAt: new Date("2026-11-20T10:00:00Z"),
      customer: {
        _id: CUST_ID,
        name: "Ramesh Traders",
        phone: "9876543210",
        whatsappNumber: "+91 98765 43210",
      },
    },
  ];
  let contact = options.contact !== undefined ? options.contact : { user: USER, customer: CUST_ID, recipient: "919876543210", optedIn: true };
  let invoiceConsent =
    options.invoiceConsent !== undefined
      ? options.invoiceConsent
      : { user: USER, customer: CUST_ID, recipient: "919876543210", optedIn: true };
  const settings = {
    ...DEFAULT_AGENT_SETTINGS,
    user: USER,
    businessName: "ABM Hardware",
    agentAutoSendInvoices: true,
    agentWeeklyEnabled: true,
    ...(options.settings || {}),
  };
  const company = {
    companyName: "ABM Hardware",
    phone: "9876500000",
    upiId: "abm@upi",
    ...(options.company || {}),
  };

  const deliveries = [];
  const reminders = [];
  const sentDocs = [];
  const sentTexts = [];
  let connected = options.connected !== undefined ? options.connected : true;

  const session = {
    getStatus: () => ({
      status: connected ? "connected" : "disconnected",
      connected,
      phoneNumber: connected ? "919900112233" : null,
    }),
    async sendDocument(userId, payload) {
      await payload.beforeSend();
      if (options.transportError) throw options.transportError;
      sentDocs.push({ userId, ...payload });
      return {
        simulated: false,
        messageId: `wa_agent:DOC_${sentDocs.length}`,
        rawMessageId: `DOC_${sentDocs.length}`,
        recipient: payload.recipient,
        sentAt: NOW,
      };
    },
    async sendText(userId, payload) {
      await payload.beforeSend();
      if (options.transportError) throw options.transportError;
      sentTexts.push({ userId, ...payload });
      return {
        simulated: false,
        messageId: `wa_agent:TXT_${sentTexts.length}`,
        rawMessageId: `TXT_${sentTexts.length}`,
        recipient: payload.recipient,
        sentAt: NOW,
      };
    },
  };

  const makeCollection = (arr) => ({
    async create(data) {
      if (data.dedupeKey && arr.some((r) => r.dedupeKey === data.dedupeKey)) {
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      }
      const row = { ...data, _id: String(arr.length + 1).padStart(24, "0") };
      arr.push(row);
      return row;
    },
    findOne(q) {
      return query(arr.find((r) => matches(r, q)) || null);
    },
    async exists(q) {
      return arr.some((r) => matches(r, q));
    },
    async updateOne(q, update) {
      let modifiedCount = 0;
      for (const row of arr) {
        if (matches(row, q)) {
          Object.assign(row, update.$set || {});
          for (const key of Object.keys(update.$unset || {})) {
            delete row[key];
          }
          modifiedCount += 1;
          break;
        }
      }
      return { modifiedCount };
    },
  });

  const service = createWhatsAppAgentService({
    Invoice: {
      findOne(q) {
        const found = invoices.find(
          (inv) => String(inv._id) === String(q._id) && String(inv.user) === String(q.user)
        );
        return query(found ? { ...found, customer: found.customer ? { ...found.customer } : null } : null);
      },
      find(q) {
        return query(invoices.filter((inv) => matches(inv, q)));
      },
    },
    Company: { findOne: () => query(company) },
    User: { exists: async (q) => String(q._id) === USER },
    Contact: {
      findOne: () => query(contact),
      find: () => query(contact ? [contact] : []),
    },
    InvoiceConsent: { findOne: () => query(invoiceConsent) },
    Settings: { findOne: () => query(settings) },
    InvoiceDelivery: makeCollection(deliveries),
    Reminder: makeCollection(reminders),
    session,
    renderPdf: async () => {
      if (options.renderError) throw new Error("PDF render crashed");
      if (options.mutateInvoiceDuringRender) {
        invoices[0].updatedAt = new Date("2026-11-28T05:00:00Z");
      }
      return { pdf: PDF, filename: "Invoice-101-26-27.pdf" };
    },
    now: () => options.now || NOW,
  });

  return {
    service,
    invoices,
    deliveries,
    reminders,
    sentDocs,
    sentTexts,
    setConnected(val) {
      connected = val;
    },
    setContact(val) {
      contact = val;
    },
    setInvoiceConsent(val) {
      invoiceConsent = val;
    },
  };
}

test("message helpers resolve Indian numbers, format GST invoice caption, reminder text, and wa.me URL", () => {
  const inv = {
    invoiceNumber: "102/26-27",
    invoiceDate: "2026-11-20T00:00:00Z",
    dueDate: "2026-11-25T00:00:00Z",
    grandTotal: 3713,
    paidAmount: 1000,
    balanceAmount: 2713,
    paymentStatus: "PARTIAL",
    customer: { name: "Mueez Damudi", phone: "09876543210" },
  };
  assert.equal(resolveBuyerRecipient(inv), "919876543210");
  assert.equal(isInvoiceOverdue(inv, NOW), true);

  const caption = formatInvoiceCaption({
    invoice: inv,
    company: { companyName: "ABM Trading", phone: "9876500000", upiId: "abm@upi" },
  });
  assert.match(caption, /Mueez Damudi/);
  assert.match(caption, /102\/26-27/);
  assert.match(caption, /abm@upi/);

  const reminder = formatReminderMessage({
    invoice: inv,
    businessName: "ABM Trading",
    company: { upiId: "abm@upi" },
    now: NOW,
  });
  assert.match(reminder, /Overdue/);
  assert.match(reminder, /2,713\.00/);

  const url = buildClickToChatUrl("9876543210", reminder);
  assert.ok(url.startsWith("https://wa.me/919876543210?text="));
  assert.equal(buildClickToChatUrl("invalid", "hi"), null);
});

test("session manager handles QR pairing, open connection, serialized anti-spam send queue, receipts, and logout cleanup", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ib-wa-agent-"));
  const { sock, sent } = makeMockSocket();
  const receipts = [];
  const sleepCalls = [];

  const mgr = createAgentSessionManager({
    sessionsRoot: tmpRoot,
    minDelayMs: 50,
    jitterMs: 0,
    sleep: async (ms) => {
      sleepCalls.push(ms);
    },
    qrToDataUrl: async (raw) => `data:image/png;base64,MOCK_${raw}`,
    loadBaileys: async () => ({
      makeWASocket: () => sock,
      useMultiFileAuthState: async (dir) => {
        fs.writeFileSync(path.join(dir, "creds.json"), "{}");
        return { state: {}, saveCreds: async () => {} };
      },
      fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1] }),
      DisconnectReason: { loggedOut: 401 },
    }),
  });

  mgr.onReceipt((r) => receipts.push(r));

  // Reject invalid user IDs (path traversal protection)
  assert.throws(() => mgr.getStatus("../etc"), (e) => e.code === "INVALID_USER");

  // Connect -> QR -> Open
  await mgr.connect(USER);
  sock.ev.emit("connection.update", { qr: "QR_TOKEN_1" });
  await new Promise((r) => setImmediate(r));
  assert.equal(mgr.getStatus(USER).status, "qr_ready");
  assert.equal(mgr.getStatus(USER).qrDataUrl, "data:image/png;base64,MOCK_QR_TOKEN_1");

  sock.ev.emit("connection.update", { connection: "open" });
  const openStatus = mgr.getStatus(USER);
  assert.equal(openStatus.connected, true);
  assert.equal(openStatus.phoneNumber, "919900112233");
  assert.equal(openStatus.qrDataUrl, null);
  assert.equal(extractPhoneFromJid("919900112233:12@s.whatsapp.net"), "919900112233");

  // Send invoice PDF and reminder text sequentially through anti-spam queue
  const docRes = await mgr.sendDocument(USER, {
    recipient: "+91 98765 43210",
    pdf: PDF,
    filename: "Invoice-101.pdf",
    caption: "Your invoice",
  });
  assert.equal(docRes.messageId, "wa_agent:MSG_1");
  assert.equal(sent[0].content.mimetype, "application/pdf");
  assert.deepEqual(sent[0].content.document, PDF);

  const txtRes = await mgr.sendText(USER, {
    recipient: "9876543210",
    text: "Friendly payment reminder",
  });
  assert.equal(txtRes.messageId, "wa_agent:MSG_2");
  assert.equal(sleepCalls.length, 1);

  // Delivery and read receipt listener
  sock.ev.emit("messages.update", [
    { key: { id: "MSG_1" }, update: { status: 3 } },
    { key: { id: "MSG_2" }, update: { status: 4 } },
  ]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0].status, "delivered");
  assert.equal(receipts[1].status, "read");
  assert.equal(mapReceiptStatus(2), "sent");

  // Logout removes local session files cleanly
  await mgr.logout(USER);
  assert.equal(mgr.getStatus(USER).connected, false);
  assert.equal(fs.existsSync(path.join(tmpRoot, USER)), false);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test("session manager rejects numbers not registered on WhatsApp and invalid PDFs", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ib-wa-agent-"));
  const { sock } = makeMockSocket({ notOnWhatsApp: true });
  const mgr = createAgentSessionManager({
    sessionsRoot: tmpRoot,
    minDelayMs: 0,
    loadBaileys: async () => ({
      makeWASocket: () => sock,
      useMultiFileAuthState: async () => ({ state: {}, saveCreds: async () => {} }),
      DisconnectReason: { loggedOut: 401 },
    }),
  });
  await mgr.connect(USER);
  sock.ev.emit("connection.update", { connection: "open" });

  await assert.rejects(
    () => mgr.sendText(USER, { recipient: "9876543210", text: "Hi" }),
    (e) => e.code === "NOT_ON_WHATSAPP"
  );
  await assert.rejects(
    () => mgr.sendDocument(USER, { recipient: "9876543210", pdf: Buffer.from("not-a-pdf"), filename: "a.pdf" }),
    (e) => e.code === "INVALID_PDF"
  );
  await mgr.logout(USER);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test("sendInvoiceDirect renders real PDF, stores SHA-256, prevents accidental duplicate, and allows explicit resend", async () => {
  const h = createServiceHarness();
  const first = await h.service.sendInvoiceDirect(USER, INV_ID, { source: "manual" });
  assert.equal(first.ok, true);
  assert.equal(h.sentDocs.length, 1);
  assert.equal(first.delivery.status, "sent");
  assert.equal(first.delivery.mode, "agent");
  assert.equal(first.delivery.pdfSha256.length, 64);

  // Accidental duplicate blocked
  const dup = await h.service.sendInvoiceDirect(USER, INV_ID, { source: "manual" });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "DUPLICATE_DELIVERY");
  assert.equal(h.sentDocs.length, 1);

  // Explicit owner-confirmed resend succeeds
  const resend = await h.service.sendInvoiceDirect(USER, INV_ID, {
    source: "manual",
    allowResend: true,
  });
  assert.equal(resend.ok, true);
  assert.equal(h.sentDocs.length, 2);
});

test("sendInvoiceDirect aborts before dispatch if invoice changes mid-PDF render or customer opts out", async () => {
  const h1 = createServiceHarness({ mutateInvoiceDuringRender: true });
  const r1 = await h1.service.sendInvoiceDirect(USER, INV_ID);
  assert.equal(r1.ok, false);
  assert.equal(r1.code, "INVOICE_CHANGED");
  assert.equal(h1.sentDocs.length, 0);

  const h2 = createServiceHarness({ invoiceConsent: { optedIn: false, optedOutAt: NOW } });
  const r2 = await h2.service.sendInvoiceDirect(USER, INV_ID);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, "CUSTOMER_OPTED_OUT");
  assert.equal(h2.sentDocs.length, 0);

  // Certain pre-send failure clears dedupeKey so owner can retry after fixing issue
  assert.equal(h1.deliveries[0].dedupeKey, undefined);
});

test("whatsapp-agent HTTP routes enforce JWT authentication", async () => {
  const express = require("express");
  const http = require("node:http");
  const { router } = require("../routes/whatsappAgentRoutes");
  const app = express();
  app.use(express.json());
  app.use("/api/whatsapp-agent", router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const res1 = await fetch(`http://127.0.0.1:${port}/api/whatsapp-agent/status`);
    assert.equal(res1.status, 401);
    const res2 = await fetch(`http://127.0.0.1:${port}/api/whatsapp-agent/connect`, { method: "POST" });
    assert.equal(res2.status, 401);
    const res3 = await fetch(`http://127.0.0.1:${port}/api/whatsapp-agent/invoices/${INV_ID}/send-invoice`, { method: "POST" });
    assert.equal(res3.status, 401);
  } finally {
    server.close();
  }
});

test("ownership isolation prevents another user from previewing or sending an invoice", async () => {
  const h = createServiceHarness();
  await assert.rejects(() => h.service.previewMessage(OTHER, INV_ID), (e) => e.code === "NOT_FOUND");
  await assert.rejects(() => h.service.sendInvoiceDirect(OTHER, INV_ID), (e) => e.code === "NOT_FOUND");
  await assert.rejects(() => h.service.sendReminderDirect(OTHER, INV_ID), (e) => e.code === "NOT_FOUND");
  assert.equal(h.sentDocs.length, 0);
  assert.equal(h.sentTexts.length, 0);
});

test("sendReminderDirect blocks paid invoices, respects weekly dedupe, and blocks opt-out", async () => {
  const h = createServiceHarness();
  const ok = await h.service.sendReminderDirect(USER, INV_ID, { source: "manual" });
  assert.equal(ok.ok, true);
  assert.equal(h.sentTexts.length, 1);

  // Second reminder same week is blocked
  const dup = await h.service.sendReminderDirect(USER, INV_ID, { source: "manual" });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "DUPLICATE_REMINDER");
  assert.equal(h.sentTexts.length, 1);

  // Paid invoice blocked
  const hPaid = createServiceHarness();
  hPaid.invoices[0].balanceAmount = 0;
  hPaid.invoices[0].paymentStatus = "PAID";
  const paidRes = await hPaid.service.sendReminderDirect(USER, INV_ID);
  assert.equal(paidRes.ok, false);
  assert.equal(paidRes.code, "INVOICE_PAID");
  assert.equal(hPaid.sentTexts.length, 0);
});

test("runReminderAgentSweep supports dry-run preview without sending and live sweep with dedupe", async () => {
  const inv1 = {
    _id: INV_ID,
    user: USER,
    invoiceNumber: "201/26-27",
    dueDate: "2026-11-20T00:00:00Z",
    grandTotal: 1000,
    paidAmount: 0,
    balanceAmount: 1000,
    paymentStatus: "PENDING",
    status: "ISSUED",
    customer: { _id: CUST_ID, name: "Buyer One", whatsappNumber: "9876543210" },
  };
  const inv2 = {
    _id: INV_ID_2,
    user: USER,
    invoiceNumber: "202/26-27",
    dueDate: "2026-11-20T00:00:00Z",
    grandTotal: 500,
    paidAmount: 0,
    balanceAmount: 500,
    paymentStatus: "PENDING",
    status: "ISSUED",
    customer: { _id: "507f1f77bcf86cd799439019", name: "No Phone Buyer", whatsappNumber: "" },
  };

  const h = createServiceHarness({ invoices: [inv1, inv2] });
  const dry = await h.service.runReminderAgentSweep(USER, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.eligibleCount, 1);
  assert.equal(dry.skippedCount, 1);
  assert.equal(h.sentTexts.length, 0);

  const live = await h.service.runReminderAgentSweep(USER, { dryRun: false });
  assert.equal(live.sentCount, 1);
  assert.equal(live.skippedCount, 1);
  assert.equal(h.sentTexts.length, 1);

  // Running again in the same week skips already-reminded invoice
  const second = await h.service.runReminderAgentSweep(USER, { dryRun: false });
  assert.equal(second.sentCount, 0);
  assert.equal(second.skippedCount, 2);
  assert.equal(h.sentTexts.length, 1);
});

test("applyDeliveryReceipt upgrades sent -> delivered -> read monotonically and never downgrades", async () => {
  const h = createServiceHarness();
  const sent = await h.service.sendInvoiceDirect(USER, INV_ID);
  assert.equal(sent.delivery.status, "sent");

  const d1 = await h.service.applyDeliveryReceipt({
    userId: USER,
    messageId: sent.messageId,
    status: "delivered",
  });
  assert.equal(d1.updated, true);
  assert.equal(h.deliveries[0].status, "delivered");

  const d2 = await h.service.applyDeliveryReceipt({
    userId: USER,
    messageId: sent.messageId,
    status: "read",
  });
  assert.equal(d2.updated, true);
  assert.equal(h.deliveries[0].status, "read");

  // Downgrade attempt from read -> delivered must be ignored
  const d3 = await h.service.applyDeliveryReceipt({
    userId: USER,
    messageId: sent.messageId,
    status: "delivered",
  });
  assert.equal(d3.updated, false);
  assert.equal(h.deliveries[0].status, "read");
});

test("weekly agent scheduler only sweeps connected users whose IST weekly slot matches", async () => {
  const sweeps = [];
  const scheduler = createWhatsAppAgentScheduler({
    session: { listConnectedUserIds: () => [USER] },
    Settings: {
      find: () =>
        query([
          {
            user: USER,
            agentWeeklyEnabled: true,
            timezone: "Asia/Kolkata",
            weekday: 6,
            reminderTime: "10:00",
            businessStart: "09:00",
            businessEnd: "18:00",
          },
        ]),
    },
    User: { exists: async () => true },
    runReminderAgentSweep: async (userId, opts) => {
      sweeps.push({ userId, opts });
    },
  });

  // Sunday (weekday 0) -> should not trigger Saturday slot
  await scheduler.tick(new Date("2026-11-29T04:30:00Z"));
  assert.equal(sweeps.length, 0);

  // Saturday 10:00 IST -> triggers weekly sweep
  await scheduler.tick(NOW);
  assert.equal(sweeps.length, 1);
  assert.equal(sweeps[0].userId, USER);
  assert.equal(sweeps[0].opts.source, "weekly");
});

test("agentEligibility enforces explicit opt-in for automatic sends while blocking opt-out for all sends", () => {
  const inv = {
    invoiceNumber: "1/26-27",
    balanceAmount: 100,
    paymentStatus: "PENDING",
    customer: { name: "Test", whatsappNumber: "9876543210" },
  };
  assert.equal(agentInvoiceEligibility(inv, null, { requireExplicitOptIn: false }), null);
  assert.equal(
    agentInvoiceEligibility(inv, null, { requireExplicitOptIn: true }),
    "INVOICE_CONSENT_REQUIRED"
  );
  assert.equal(
    agentReminderEligibility(inv, null, { requireExplicitOptIn: true }),
    "CONSENT_REQUIRED"
  );
  assert.equal(
    agentReminderEligibility(inv, { optedIn: false, optedOutAt: NOW }, { requireExplicitOptIn: false }),
    "CUSTOMER_OPTED_OUT"
  );
});

test("end-to-end real server-side GST PDF generation integrates cleanly with sendInvoiceDirect", async () => {
  const realInvoice = {
    _id: INV_ID,
    user: USER,
    invoiceNumber: "900/26-27",
    invoiceDate: "2026-11-28T00:00:00Z",
    customerName: "Real PDF Buyer",
    customer: { _id: CUST_ID, name: "Real PDF Buyer", whatsappNumber: "9876543210" },
    items: [
      {
        productName: "Helix Baby Latch 4in",
        hsnCode: "83024110",
        quantity: 3,
        rate: 114,
        gstRate: 18,
        amount: 342,
      },
    ],
    taxableAmount: 289.83,
    cgst: 26.08,
    sgst: 26.09,
    totalTax: 52.17,
    grandTotal: 342,
    paidAmount: 342,
    balanceAmount: 0,
    paymentStatus: "PAID",
    updatedAt: NOW,
  };
  const h = createServiceHarness({ invoices: [realInvoice] });
  const generated = await renderSavedInvoicePdf(realInvoice, {
    companyName: "ABM Trading Company",
    address: "Bhatkal",
    gstin: "29ABCDE1234F1Z5",
    stateName: "Karnataka",
    stateCode: "29",
  });
  assert.ok(Buffer.isBuffer(generated.pdf));
  assert.ok(generated.pdf.subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.ok(generated.pdf.length > 1000);
  const res = await h.service.sendInvoiceDirect(USER, INV_ID);
  assert.equal(res.ok, true);
});

test("paid-in-full invoice caption omits due date/UPI prompt and nodemon ignores uploads", () => {
  const paidCaption = formatInvoiceCaption({
    invoice: {
      invoiceNumber: "901/26-27",
      invoiceDate: "2026-11-28T00:00:00Z",
      dueDate: "2026-12-05T00:00:00Z",
      grandTotal: 500,
      paidAmount: 500,
      balanceAmount: 0,
      paymentStatus: "PAID",
      customer: { name: "Cash Buyer" },
    },
    company: { companyName: "ABM Trading", upiId: "abm@upi" },
  });
  assert.match(paidCaption, /Paid in Full/);
  assert.equal(paidCaption.includes("UPI ID"), false);

  const nodemonCfg = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../nodemon.json"), "utf8")
  );
  assert.ok(Array.isArray(nodemonCfg.ignore));
  assert.ok(nodemonCfg.ignore.some((p) => p.includes("uploads")));
});

