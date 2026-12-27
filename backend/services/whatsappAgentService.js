const crypto = require("node:crypto");
const Invoice = require("../models/Invoice");
const Company = require("../models/CompanySettings");
const User = require("../models/User");
const Contact = require("../models/WhatsAppContact");
const Settings = require("../models/WhatsAppSettings");
const Reminder = require("../models/WhatsAppReminder");
const InvoiceConsent = require("../models/WhatsAppInvoiceConsent");
const InvoiceDelivery = require("../models/WhatsAppInvoiceDelivery");
const { inBusinessHours, weeklySlot, weekKey, allowedPriorStatuses } = require("../utils/whatsapp");
const {
  resolveBuyerRecipient,
  isInvoiceOverdue,
  formatInvoiceCaption,
  formatReminderMessage,
  buildClickToChatUrl,
} = require("../utils/whatsappAgentMessages");
const { WhatsAppError } = require("./whatsappService");
const { renderSavedInvoicePdf } = require("./invoicePdfService");
const defaultSession = require("./whatsappAgentSession");

const DEFAULT_AGENT_SETTINGS = {
  businessName: "",
  weeklyEnabled: false,
  agentAutoSendInvoices: false,
  agentWeeklyEnabled: false,
  timezone: "Asia/Kolkata",
  weekday: 6,
  reminderTime: "10:00",
  businessStart: "09:00",
  businessEnd: "18:00",
};

function agentInvoiceEligibility(invoice, consent, { requireExplicitOptIn = false } = {}) {
  if (!invoice) return "INVOICE_NOT_FOUND";
  if (invoice.status === "CANCELLED" || invoice.cancelledAt || invoice.cancelled === true) {
    return "INVOICE_CANCELLED";
  }
  const recipient = resolveBuyerRecipient(invoice);
  if (!recipient) return "INVALID_WHATSAPP_NUMBER";
  if (consent && (consent.optedOutAt || consent.optedIn === false)) {
    return "CUSTOMER_OPTED_OUT";
  }
  if (requireExplicitOptIn) {
    if (!consent?.optedIn) return "INVOICE_CONSENT_REQUIRED";
    if (consent.recipient && consent.recipient !== recipient) {
      return "NUMBER_CHANGED_RECONSENT_REQUIRED";
    }
  }
  return null;
}

function agentReminderEligibility(invoice, contact, { requireExplicitOptIn = false } = {}) {
  if (!invoice) return "INVOICE_NOT_FOUND";
  if (invoice.status === "CANCELLED" || invoice.cancelledAt || invoice.cancelled === true) {
    return "INVOICE_CANCELLED";
  }
  if (
    !Number.isFinite(Number(invoice.balanceAmount)) ||
    Number(invoice.balanceAmount) <= 0 ||
    invoice.paymentStatus === "PAID"
  ) {
    return "INVOICE_PAID";
  }
  const recipient = resolveBuyerRecipient(invoice);
  if (!recipient) return "INVALID_WHATSAPP_NUMBER";
  if (contact && (contact.optedOutAt || contact.optedIn === false)) {
    return "CUSTOMER_OPTED_OUT";
  }
  if (requireExplicitOptIn) {
    if (!contact?.optedIn) return "CONSENT_REQUIRED";
    if (contact.recipient && contact.recipient !== recipient) {
      return "NUMBER_CHANGED_RECONSENT_REQUIRED";
    }
  }
  return null;
}

function createWhatsAppAgentService(deps = {}) {
  const db = {
    Invoice,
    Company,
    User,
    Contact,
    Settings,
    Reminder,
    InvoiceConsent,
    InvoiceDelivery,
    ...deps,
  };
  const session = deps.session || defaultSession;
  const renderPdf = deps.renderPdf || renderSavedInvoicePdf;
  const nowProvider = deps.now || (() => new Date());

  async function loadInvoiceSnapshot(userId, invoiceId) {
    const invoice = await db.Invoice.findOne({ _id: invoiceId, user: userId })
      .populate("customer")
      .lean();
    if (!invoice) {
      throw new WhatsAppError("NOT_FOUND", "Invoice not found in your account.");
    }
    const customerId = invoice.customer?._id || null;
    const [contact, invoiceConsent, settings, company] = await Promise.all([
      customerId ? db.Contact.findOne({ user: userId, customer: customerId }).lean() : null,
      customerId ? db.InvoiceConsent.findOne({ user: userId, customer: customerId }).lean() : null,
      db.Settings.findOne({ user: userId }).lean(),
      db.Company.findOne().lean(),
    ]);
    return {
      invoice,
      contact,
      invoiceConsent,
      settings: { ...DEFAULT_AGENT_SETTINGS, ...(settings || {}) },
      company: company || null,
    };
  }

  async function previewMessage(userId, invoiceId, type = "invoice") {
    const { invoice, contact, invoiceConsent, settings, company } = await loadInvoiceSnapshot(
      userId,
      invoiceId
    );
    const recipient = resolveBuyerRecipient(invoice);
    const businessName = settings.businessName || company?.companyName || "IntelliBill";

    if (type === "reminder") {
      const text = formatReminderMessage({
        invoice,
        businessName,
        company,
        now: nowProvider(),
      });
      return {
        type: "reminder",
        invoiceId: String(invoice._id),
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customer?.name || invoice.customerName || "Customer",
        recipient,
        outstandingAmount: Number(invoice.balanceAmount || 0),
        overdue: isInvoiceOverdue(invoice, nowProvider()),
        ineligibleReason: agentReminderEligibility(invoice, contact, {
          requireExplicitOptIn: false,
        }),
        text,
        waMeUrl: buildClickToChatUrl(recipient, text),
      };
    }

    const text = formatInvoiceCaption({
      invoice,
      company: company || { companyName: businessName },
    });
    return {
      type: "invoice",
      invoiceId: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customer?.name || invoice.customerName || "Customer",
      recipient,
      grandTotal: Number(invoice.grandTotal || 0),
      balanceAmount: Number(invoice.balanceAmount || 0),
      ineligibleReason: agentInvoiceEligibility(invoice, invoiceConsent, {
        requireExplicitOptIn: false,
      }),
      text,
      waMeUrl: buildClickToChatUrl(recipient, text),
    };
  }

  async function sendInvoiceDirect(
    userId,
    invoiceId,
    { source = "manual", allowResend = false } = {}
  ) {
    const requireExplicitOptIn = source === "automatic";
    const { invoice, invoiceConsent, settings, company } = await loadInvoiceSnapshot(
      userId,
      invoiceId
    );
    const recipient = resolveBuyerRecipient(invoice);
    const agentStatus = session.getStatus(userId);

    const reason =
      agentInvoiceEligibility(invoice, invoiceConsent, { requireExplicitOptIn }) ||
      (!company?.companyName ? "COMPANY_REQUIRED" : null) ||
      (!agentStatus.connected ? "AGENT_NOT_CONNECTED" : null);

    const baseData = {
      user: userId,
      invoice: invoice._id,
      customer: invoice.customer?._id,
      invoiceNumber: invoice.invoiceNumber,
      recipient: recipient || "",
      mode: "agent",
      source,
      templateName: "direct_whatsapp_agent_invoice",
      templateLanguage: "en",
    };

    if (reason) {
      const delivery = await db.InvoiceDelivery.create({
        ...baseData,
        status: "failed",
        outcome: "skipped",
        error: { code: reason, message: reason.replaceAll("_", " ") },
        failedAt: nowProvider(),
      });
      return { ok: false, code: reason, delivery };
    }

    let delivery;
    const dedupeKey = allowResend ? undefined : `agent:${userId}:${invoice._id}`;
    try {
      delivery = await db.InvoiceDelivery.create({
        ...baseData,
        ...(dedupeKey ? { dedupeKey } : {}),
        status: "queued",
        outcome: "pending",
        dispatchStartedAt: nowProvider(),
      });
    } catch (error) {
      if (error.code === 11000) {
        const existing = await db.InvoiceDelivery.findOne({ dedupeKey }).lean();
        return { ok: false, code: "DUPLICATE_DELIVERY", delivery: existing };
      }
      throw error;
    }

    const invoiceVersion = String(invoice.updatedAt || "");
    const customerSnapshot = JSON.stringify(invoice.customer || {});

    try {
      let generated;
      try {
        generated = await renderPdf(invoice, company);
      } catch {
        throw new WhatsAppError(
          "PDF_GENERATION_FAILED",
          "GST invoice PDF could not be generated. No message was sent."
        );
      }

      const caption = formatInvoiceCaption({
        invoice,
        company: {
          ...company,
          companyName: company.companyName || settings.businessName || "IntelliBill",
        },
      });

      await db.InvoiceDelivery.updateOne(
        { _id: delivery._id },
        {
          $set: {
            pdf: generated.pdf,
            filename: generated.filename,
            pdfSha256: crypto.createHash("sha256").update(generated.pdf).digest("hex"),
            invoiceUpdatedAt: invoice.updatedAt,
            recipient,
          },
        }
      );

      const beforeSend = async () => {
        const latest = await loadInvoiceSnapshot(userId, invoiceId);
        const blocked = agentInvoiceEligibility(latest.invoice, latest.invoiceConsent, {
          requireExplicitOptIn,
        });
        if (blocked) {
          throw new WhatsAppError(blocked, blocked.replaceAll("_", " "));
        }
        if (
          resolveBuyerRecipient(latest.invoice) !== recipient ||
          String(latest.invoice.updatedAt || "") !== invoiceVersion ||
          JSON.stringify(latest.invoice.customer || {}) !== customerSnapshot
        ) {
          throw new WhatsAppError(
            "INVOICE_CHANGED",
            "Invoice or customer WhatsApp number changed during PDF generation. No message was sent."
          );
        }
      };

      const result = await session.sendDocument(userId, {
        recipient,
        pdf: generated.pdf,
        filename: generated.filename,
        caption,
        beforeSend,
      });

      await db.InvoiceDelivery.updateOne(
        { _id: delivery._id },
        {
          $set: {
            messageId: result.messageId,
            acceptedAt: result.sentAt,
            sentAt: result.sentAt,
            status: "sent",
            outcome: "accepted",
          },
        }
      );

      const updated = await db.InvoiceDelivery.findOne({ _id: delivery._id, user: userId }).lean();
      return { ok: true, delivery: updated, messageId: result.messageId };
    } catch (error) {
      const known = error instanceof WhatsAppError;
      const uncertain = !known || error.uncertain;
      const code = known ? error.code : "DELIVERY_UNCERTAIN";
      const message = known
        ? error.message
        : "WhatsApp Agent delivery state is uncertain. Verify in WhatsApp before retrying.";

      await db.InvoiceDelivery.updateOne(
        { _id: delivery._id, status: "queued" },
        {
          $set: {
            status: uncertain ? "queued" : "failed",
            outcome: uncertain ? "uncertain" : "failed",
            error: { code, message },
            ...(uncertain ? {} : { failedAt: nowProvider() }),
          },
          ...(uncertain ? {} : { $unset: { dedupeKey: 1 } }),
        }
      );
      const updated = await db.InvoiceDelivery.findOne({ _id: delivery._id, user: userId }).lean();
      return { ok: false, code, message, delivery: updated };
    }
  }

  async function sendReminderDirect(
    userId,
    invoiceId,
    { source = "manual", respectBusinessHours = true } = {}
  ) {
    const now = nowProvider();
    const requireExplicitOptIn = source === "weekly";
    const { invoice, contact, settings, company } = await loadInvoiceSnapshot(userId, invoiceId);
    const businessName = (settings.businessName || company?.companyName || "").trim();
    const recipient = resolveBuyerRecipient(invoice);
    const agentStatus = session.getStatus(userId);
    const baseKey = `agent:${userId}:${invoice._id}:${weekKey(now, settings.timezone)}`;

    const reason =
      agentReminderEligibility(invoice, contact, { requireExplicitOptIn }) ||
      (!businessName ? "BUSINESS_NAME_REQUIRED" : null) ||
      (respectBusinessHours && !inBusinessHours(settings, now) ? "OUTSIDE_BUSINESS_HOURS" : null) ||
      (source === "weekly" && (!settings.agentWeeklyEnabled || !weeklySlot(settings, now))
        ? "SCHEDULE_NOT_DUE"
        : null) ||
      (!agentStatus.connected ? "AGENT_NOT_CONNECTED" : null);

    const text = formatReminderMessage({ invoice, businessName, company, now });
    const baseData = {
      user: userId,
      invoice: invoice._id,
      customer: invoice.customer?._id,
      invoiceNumber: invoice.invoiceNumber,
      recipient: recipient || "",
      businessName,
      template: {
        name: "direct_whatsapp_agent_reminder",
        language: "en",
        parameters: [
          invoice.customer?.name || invoice.customerName || "Customer",
          businessName,
          invoice.invoiceNumber,
          `INR ${Number(invoice.balanceAmount || 0).toFixed(2)}`,
        ],
      },
      outstandingAmount: Number(invoice.balanceAmount || 0),
      dueDate: invoice.dueDate,
      source,
      mode: "agent",
    };

    if (reason) {
      const log = {
        ...baseData,
        status: "failed",
        outcome: "skipped",
        error: { code: reason, message: reason.replaceAll("_", " ") },
        failedAt: now,
      };
      if (source === "weekly") {
        log.dedupeKey = `skip:${baseKey}:${reason}`;
      }
      let reminder = null;
      try {
        reminder = await db.Reminder.create(log);
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      return { ok: false, code: reason, reminder };
    }

    let reminder;
    try {
      reminder = await db.Reminder.create({
        ...baseData,
        dedupeKey: baseKey,
        status: "queued",
        outcome: "pending",
        dispatchStartedAt: now,
      });
    } catch (error) {
      if (error.code === 11000) {
        if (source === "manual") {
          await db.Reminder.create({
            ...baseData,
            status: "failed",
            outcome: "skipped",
            error: {
              code: "DUPLICATE_REMINDER",
              message: "This invoice already received an agent payment reminder this week.",
            },
            failedAt: now,
          });
        }
        return { ok: false, code: "DUPLICATE_REMINDER" };
      }
      throw error;
    }

    try {
      const beforeSend = async () => {
        const latest = await loadInvoiceSnapshot(userId, invoiceId);
        const blocked =
          agentReminderEligibility(latest.invoice, latest.contact, { requireExplicitOptIn }) ||
          (respectBusinessHours && !inBusinessHours(latest.settings, nowProvider())
            ? "OUTSIDE_BUSINESS_HOURS"
            : null);
        if (blocked) {
          throw new WhatsAppError(blocked, blocked.replaceAll("_", " "));
        }
        if (resolveBuyerRecipient(latest.invoice) !== recipient) {
          throw new WhatsAppError(
            "NUMBER_CHANGED",
            "Customer WhatsApp number changed before dispatch. No reminder was sent."
          );
        }
      };

      const result = await session.sendText(userId, {
        recipient,
        text,
        beforeSend,
      });

      await db.Reminder.updateOne(
        { _id: reminder._id },
        {
          $set: {
            messageId: result.messageId,
            acceptedAt: result.sentAt,
            sentAt: result.sentAt,
            status: "sent",
            outcome: "accepted",
          },
        }
      );

      const updated = await db.Reminder.findOne({ _id: reminder._id, user: userId }).lean();
      return { ok: true, reminder: updated, messageId: result.messageId };
    } catch (error) {
      const known = error instanceof WhatsAppError;
      const uncertain = !known || error.uncertain;
      const code = known ? error.code : "DELIVERY_UNCERTAIN";
      const message = known
        ? error.message
        : "WhatsApp Agent reminder state is uncertain. Verify in WhatsApp before retrying.";

      await db.Reminder.updateOne(
        { _id: reminder._id, status: "queued" },
        {
          $set: {
            status: uncertain ? "queued" : "failed",
            outcome: uncertain ? "uncertain" : "failed",
            error: { code, message },
            ...(uncertain ? {} : { failedAt: nowProvider() }),
          },
          ...(uncertain ? {} : { $unset: { dedupeKey: 1 } }),
        }
      );
      const updated = await db.Reminder.findOne({ _id: reminder._id, user: userId }).lean();
      return { ok: false, code, message, reminder: updated };
    }
  }

  async function runReminderAgentSweep(
    userId,
    { dryRun = true, source = "manual", limit = 25, respectBusinessHours = true } = {}
  ) {
    const now = nowProvider();
    const [settingsDoc, company] = await Promise.all([
      db.Settings.findOne({ user: userId }).lean(),
      db.Company.findOne().lean(),
    ]);
    const settings = { ...DEFAULT_AGENT_SETTINGS, ...(settingsDoc || {}) };
    const businessName = (settings.businessName || company?.companyName || "").trim();
    const requireExplicitOptIn = source === "weekly";

    const outstanding = await db.Invoice.find({
      user: userId,
      balanceAmount: { $gt: 0 },
      paymentStatus: { $ne: "PAID" },
    })
      .populate("customer")
      .sort({ dueDate: 1, _id: 1 })
      .limit(Math.min(Math.max(Number(limit) || 25, 1), 50))
      .lean();

    const customerIds = outstanding.map((inv) => inv.customer?._id).filter(Boolean);
    const contacts = customerIds.length
      ? await db.Contact.find({ user: userId, customer: { $in: customerIds } }).lean()
      : [];
    const contactMap = new Map(contacts.map((c) => [String(c.customer), c]));

    const currentWeek = weekKey(now, settings.timezone);
    const results = [];
    let sentCount = 0;
    let eligibleCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const invoice of outstanding) {
      const contact = invoice.customer?._id ? contactMap.get(String(invoice.customer._id)) : null;
      const recipient = resolveBuyerRecipient(invoice);
      const dedupeKey = `agent:${userId}:${invoice._id}:${currentWeek}`;
      const alreadySentThisWeek = !!(await db.Reminder.exists({ dedupeKey }));

      if (dryRun) {
        const reason =
          agentReminderEligibility(invoice, contact, { requireExplicitOptIn }) ||
          (!businessName ? "BUSINESS_NAME_REQUIRED" : null) ||
          (respectBusinessHours && !inBusinessHours(settings, now)
            ? "OUTSIDE_BUSINESS_HOURS"
            : null) ||
          (alreadySentThisWeek ? "DUPLICATE_REMINDER" : null);

        const message = formatReminderMessage({ invoice, businessName, company, now });
        if (reason) {
          skippedCount += 1;
        } else {
          eligibleCount += 1;
        }

        results.push({
          invoiceId: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer?.name || invoice.customerName || "Customer",
          recipient,
          outstandingAmount: Number(invoice.balanceAmount || 0),
          overdue: isInvoiceOverdue(invoice, now),
          action: reason ? "would_skip" : "would_send",
          reason: reason || null,
          message,
          waMeUrl: buildClickToChatUrl(recipient, message),
        });
        continue;
      }

      if (alreadySentThisWeek) {
        skippedCount += 1;
        results.push({
          invoiceId: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer?.name || invoice.customerName || "Customer",
          recipient,
          outstandingAmount: Number(invoice.balanceAmount || 0),
          action: "skipped",
          reason: "DUPLICATE_REMINDER",
        });
        continue;
      }

      const outcome = await sendReminderDirect(userId, String(invoice._id), {
        source,
        respectBusinessHours,
      });

      if (outcome.ok) {
        sentCount += 1;
        results.push({
          invoiceId: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer?.name || invoice.customerName || "Customer",
          recipient,
          outstandingAmount: Number(invoice.balanceAmount || 0),
          action: "sent",
          messageId: outcome.messageId,
        });
      } else if (outcome.reminder?.outcome === "skipped" || outcome.code === "DUPLICATE_REMINDER") {
        skippedCount += 1;
        results.push({
          invoiceId: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer?.name || invoice.customerName || "Customer",
          recipient,
          outstandingAmount: Number(invoice.balanceAmount || 0),
          action: "skipped",
          reason: outcome.code,
        });
      } else {
        failedCount += 1;
        results.push({
          invoiceId: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer?.name || invoice.customerName || "Customer",
          recipient,
          outstandingAmount: Number(invoice.balanceAmount || 0),
          action: "failed",
          reason: outcome.code,
          message: outcome.message || outcome.code,
        });
        if (outcome.code === "AGENT_NOT_CONNECTED") {
          break;
        }
      }
    }

    return {
      dryRun,
      totalEvaluated: outstanding.length,
      eligibleCount,
      sentCount,
      skippedCount,
      failedCount,
      results,
    };
  }

  async function applyDeliveryReceipt({ userId, messageId, status }) {
    const prior = allowedPriorStatuses[status];
    if (!messageId || !prior) return { updated: false };
    const timestampField =
      status === "sent" ? "sentAt" : status === "delivered" ? "deliveredAt" : "readAt";
    const now = nowProvider();
    const filter = {
      messageId,
      ...(userId ? { user: userId } : {}),
      status: { $in: prior },
    };
    const update = { $set: { status, [timestampField]: now } };

    const [remRes, delRes] = await Promise.all([
      db.Reminder.updateOne(filter, update),
      db.InvoiceDelivery.updateOne(filter, update),
    ]);
    return {
      updated: (remRes?.modifiedCount || 0) + (delRes?.modifiedCount || 0) > 0,
    };
  }

  async function maybeAutoSendInvoiceOnSale(userId, invoiceId) {
    try {
      const settings = await db.Settings.findOne({ user: userId }).lean();
      if (!settings?.agentAutoSendInvoices) {
        return { triggered: false, reason: "AUTO_SEND_DISABLED" };
      }
      if (!session.getStatus(userId).connected) {
        return { triggered: false, reason: "AGENT_NOT_CONNECTED" };
      }
      const result = await sendInvoiceDirect(userId, invoiceId, {
        source: "automatic",
        allowResend: false,
      });
      return { triggered: true, ...result };
    } catch {
      return { triggered: false, reason: "AGENT_AUTO_SEND_ERROR" };
    }
  }

  return {
    loadInvoiceSnapshot,
    previewMessage,
    sendInvoiceDirect,
    sendReminderDirect,
    runReminderAgentSweep,
    applyDeliveryReceipt,
    maybeAutoSendInvoiceOnSale,
  };
}

const defaultService = createWhatsAppAgentService();

module.exports = {
  DEFAULT_AGENT_SETTINGS,
  agentInvoiceEligibility,
  agentReminderEligibility,
  createWhatsAppAgentService,
  ...defaultService,
};
