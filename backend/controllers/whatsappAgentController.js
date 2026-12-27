const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Company = require("../models/CompanySettings");
const Contact = require("../models/WhatsAppContact");
const InvoiceConsent = require("../models/WhatsAppInvoiceConsent");
const Settings = require("../models/WhatsAppSettings");
const Reminder = require("../models/WhatsAppReminder");
const InvoiceDelivery = require("../models/WhatsAppInvoiceDelivery");
const session = require("../services/whatsappAgentSession");
const agentService = require("../services/whatsappAgentService");
const { resolveBuyerRecipient, isInvoiceOverdue } = require("../utils/whatsappAgentMessages");

const validId = (value) =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error.code === "NOT_FOUND") {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.code === "INVALID_USER") {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(503).json({
      success: false,
      message: error.message || "WhatsApp Agent operation failed. Check status and history.",
    });
  }
};

exports.status = safe(async (req, res) => {
  const userId = String(req.user.id);
  const [settingsDoc, company, sentInvoicesCount, sentRemindersCount] = await Promise.all([
    Settings.findOne({ user: userId }).lean(),
    Company.findOne().lean(),
    InvoiceDelivery.countDocuments({ user: userId, mode: "agent", outcome: "accepted" }),
    Reminder.countDocuments({ user: userId, mode: "agent", outcome: "accepted" }),
  ]);

  const settings = {
    ...agentService.DEFAULT_AGENT_SETTINGS,
    ...(settingsDoc || {}),
    businessName: settingsDoc?.businessName || company?.companyName || "",
  };

  res.json({
    success: true,
    agent: session.getStatus(userId),
    settings,
    stats: {
      sentInvoicesCount,
      sentRemindersCount,
    },
    costNote: "Direct WhatsApp Web Agent — Rs. 0 API cost (uses your linked WhatsApp device).",
  });
});

exports.connect = safe(async (req, res) => {
  const agent = await session.connect(String(req.user.id));
  res.json({
    success: true,
    agent,
    message:
      agent.status === "connected"
        ? "WhatsApp Agent is already connected."
        : "WhatsApp Agent session started. Scan the QR code with WhatsApp → Linked Devices.",
  });
});

exports.disconnect = safe(async (req, res) => {
  const agent = await session.disconnect(String(req.user.id));
  res.json({
    success: true,
    agent,
    message: "WhatsApp Agent disconnected. Saved session kept for quick reconnect.",
  });
});

exports.logout = safe(async (req, res) => {
  const agent = await session.logout(String(req.user.id));
  res.json({
    success: true,
    agent,
    message: "WhatsApp device unlinked and local session credentials cleared.",
  });
});

exports.saveSettings = safe(async (req, res) => {
  const b = req.body || {};
  const times = [b.reminderTime, b.businessStart, b.businessEnd];
  if (
    typeof b.businessName !== "string" ||
    !b.businessName.trim() ||
    b.businessName.trim().length > 120 ||
    typeof b.agentAutoSendInvoices !== "boolean" ||
    typeof b.agentWeeklyEnabled !== "boolean" ||
    !Number.isInteger(b.weekday) ||
    b.weekday < 0 ||
    b.weekday > 6 ||
    times.some((t) => typeof t !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ||
    b.businessStart >= b.businessEnd ||
    b.reminderTime < b.businessStart ||
    b.reminderTime >= b.businessEnd
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Provide a valid business name, weekday 0–6, boolean automation toggles, and valid IST business hours containing the reminder time.",
    });
  }

  const settings = await Settings.findOneAndUpdate(
    { user: req.user.id },
    {
      $set: {
        businessName: b.businessName.trim(),
        agentAutoSendInvoices: b.agentAutoSendInvoices,
        agentWeeklyEnabled: b.agentWeeklyEnabled,
        weekday: b.weekday,
        reminderTime: b.reminderTime,
        businessStart: b.businessStart,
        businessEnd: b.businessEnd,
        timezone: "Asia/Kolkata",
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  );

  res.json({ success: true, settings, message: "WhatsApp Agent settings saved." });
});

exports.invoices = safe(async (req, res) => {
  const userId = String(req.user.id);
  const scope = req.query.scope === "outstanding" ? "outstanding" : "all";
  const filter =
    scope === "outstanding"
      ? { user: userId, balanceAmount: { $gt: 0 }, paymentStatus: { $ne: "PAID" } }
      : { user: userId };

  const invoices = await Invoice.find(filter)
    .select(
      "invoiceNumber invoiceDate createdAt customer customerName customerPhone grandTotal paidAmount balanceAmount dueDate paymentStatus status cancelledAt"
    )
    .populate("customer", "name phone whatsappNumber")
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const customerIds = invoices.map((inv) => inv.customer?._id).filter(Boolean);
  const invoiceIds = invoices.map((inv) => inv._id);

  const [contacts, invoiceConsents, deliveries, reminders] = await Promise.all([
    customerIds.length ? Contact.find({ user: userId, customer: { $in: customerIds } }).lean() : [],
    customerIds.length
      ? InvoiceConsent.find({ user: userId, customer: { $in: customerIds } }).lean()
      : [],
    invoiceIds.length
      ? InvoiceDelivery.find({ user: userId, invoice: { $in: invoiceIds }, mode: "agent" })
          .select("invoice status outcome messageId createdAt")
          .sort({ createdAt: -1 })
          .lean()
      : [],
    invoiceIds.length
      ? Reminder.find({ user: userId, invoice: { $in: invoiceIds }, mode: "agent" })
          .select("invoice status outcome messageId createdAt")
          .sort({ createdAt: -1 })
          .lean()
      : [],
  ]);

  const contactMap = new Map(contacts.map((c) => [String(c.customer), c]));
  const consentMap = new Map(invoiceConsents.map((c) => [String(c.customer), c]));
  const lastDeliveryMap = new Map();
  for (const d of deliveries) {
    const key = String(d.invoice);
    if (!lastDeliveryMap.has(key)) lastDeliveryMap.set(key, d);
  }
  const lastReminderMap = new Map();
  for (const r of reminders) {
    const key = String(r.invoice);
    if (!lastReminderMap.has(key)) lastReminderMap.set(key, r);
  }

  const now = new Date();
  const rows = invoices.map((inv) => {
    const custId = inv.customer?._id ? String(inv.customer._id) : null;
    const contact = custId ? contactMap.get(custId) : null;
    const invConsent = custId ? consentMap.get(custId) : null;
    const recipient = resolveBuyerRecipient(inv);
    return {
      ...inv,
      recipient,
      overdue: isInvoiceOverdue(inv, now),
      invoiceIneligibleReason: agentService.agentInvoiceEligibility(inv, invConsent, {
        requireExplicitOptIn: false,
      }),
      reminderIneligibleReason: agentService.agentReminderEligibility(inv, contact, {
        requireExplicitOptIn: false,
      }),
      lastAgentInvoiceDelivery: lastDeliveryMap.get(String(inv._id)) || null,
      lastAgentReminder: lastReminderMap.get(String(inv._id)) || null,
    };
  });

  res.json({ success: true, invoices: rows });
});

exports.preview = safe(async (req, res) => {
  if (!validId(req.params.invoiceId)) {
    return res.status(400).json({ success: false, message: "Invalid invoice ID." });
  }
  const type = req.query.type === "reminder" ? "reminder" : "invoice";
  const preview = await agentService.previewMessage(String(req.user.id), req.params.invoiceId, type);
  res.json({ success: true, preview });
});

exports.sendInvoice = safe(async (req, res) => {
  if (!validId(req.params.invoiceId)) {
    return res.status(400).json({ success: false, message: "Invalid invoice ID." });
  }
  const allowResend = req.body?.allowResend === true;
  const result = await agentService.sendInvoiceDirect(String(req.user.id), req.params.invoiceId, {
    source: "manual",
    allowResend,
  });
  const statusCode = result.ok ? 200 : result.code === "DUPLICATE_DELIVERY" ? 409 : 422;
  res.status(statusCode).json({
    success: result.ok,
    ...result,
    message: result.ok
      ? "GST Invoice PDF sent directly to customer via WhatsApp Agent!"
      : result.message || result.delivery?.error?.message || result.code,
  });
});

exports.sendReminder = safe(async (req, res) => {
  if (!validId(req.params.invoiceId)) {
    return res.status(400).json({ success: false, message: "Invalid invoice ID." });
  }
  const respectBusinessHours = req.body?.ignoreBusinessHours !== true;
  const result = await agentService.sendReminderDirect(String(req.user.id), req.params.invoiceId, {
    source: "manual",
    respectBusinessHours,
  });
  const statusCode = result.ok ? 200 : result.code === "DUPLICATE_REMINDER" ? 409 : 422;
  res.status(statusCode).json({
    success: result.ok,
    ...result,
    message: result.ok
      ? "Payment reminder sent directly to buyer via WhatsApp Agent!"
      : result.message || result.reminder?.error?.message || result.code,
  });
});

exports.runReminders = safe(async (req, res) => {
  const dryRun = req.body?.dryRun !== false;
  const respectBusinessHours = req.body?.ignoreBusinessHours !== true;
  const limit = req.body?.limit;

  const report = await agentService.runReminderAgentSweep(String(req.user.id), {
    dryRun,
    source: "manual",
    limit,
    respectBusinessHours,
  });

  res.json({
    success: true,
    report,
    message: dryRun
      ? `Dry-run preview complete: ${report.eligibleCount} eligible, ${report.skippedCount} skipped.`
      : `Reminder agent sweep finished: ${report.sentCount} sent, ${report.skippedCount} skipped, ${report.failedCount} failed.`,
  });
});

exports.history = safe(async (req, res) => {
  const userId = String(req.user.id);
  const [deliveries, reminders] = await Promise.all([
    InvoiceDelivery.find({ user: userId, mode: "agent" })
      .select("-dedupeKey -phoneNumberId -businessAccountId")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    Reminder.find({ user: userId, mode: "agent" })
      .select("-dedupeKey -phoneNumberId -businessAccountId")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);

  const combined = [
    ...deliveries.map((d) => ({
      _id: d._id,
      kind: "invoice",
      invoiceId: d.invoice,
      invoiceNumber: d.invoiceNumber,
      recipient: d.recipient,
      status: d.status,
      outcome: d.outcome,
      source: d.source,
      messageId: d.messageId,
      filename: d.filename,
      hasPdf: !!d.pdfSha256,
      error: d.error,
      createdAt: d.createdAt,
    })),
    ...reminders.map((r) => ({
      _id: r._id,
      kind: "reminder",
      invoiceId: r.invoice,
      invoiceNumber: r.invoiceNumber,
      recipient: r.recipient,
      outstandingAmount: r.outstandingAmount,
      status: r.status,
      outcome: r.outcome,
      source: r.source,
      messageId: r.messageId,
      error: r.error,
      createdAt: r.createdAt,
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  res.json({ success: true, history: combined.slice(0, 60) });
});
