const crypto = require("node:crypto");
const Invoice = require("../models/Invoice"), Company = require("../models/CompanySettings"), User = require("../models/User");
const Consent = require("../models/WhatsAppInvoiceConsent"), Delivery = require("../models/WhatsAppInvoiceDelivery");
const { getInvoiceDeliveryConfig } = require("../config/whatsappInvoiceDelivery");
const { normalizeIndianNumber } = require("../utils/whatsapp");
const { WhatsAppError } = require("./whatsappService");
const { renderSavedInvoicePdf } = require("./invoicePdfService");
const { sendInvoiceDocument } = require("./whatsappInvoiceTransport");
function invoiceEligibility(invoice, consent) {
    if (!invoice)
        return "NOT_FOUND";
    if (invoice.status === "CANCELLED" || invoice.cancelledAt)
        return "INVOICE_CANCELLED";
    if (!invoice.customer?.name)
        return "CUSTOMER_REQUIRED";
    const recipient = normalizeIndianNumber(invoice.customer.whatsappNumber);
    if (!recipient)
        return "INVALID_NUMBER";
    if (!consent?.optedIn || consent.optedOutAt)
        return "INVOICE_CONSENT_REQUIRED";
    if (consent.recipient !== recipient)
        return "NUMBER_CHANGED_RECONSENT_REQUIRED";
    return null; // Paid invoices are eligible for delivery; this is not a payment reminder.
}
function createInvoiceDeliveryService(deps = {}) {
    const db = { Invoice, Company, User, Consent, Delivery, ...deps };
    const getConfig = deps.getConfig || getInvoiceDeliveryConfig;
    const render = deps.render || renderSavedInvoicePdf, transport = deps.transport || sendInvoiceDocument;
    async function snapshot(user, id) {
        const invoice = await db.Invoice.findOne({ _id: id, user }).populate("customer").lean();
        if (!invoice)
            throw new WhatsAppError("NOT_FOUND", "Invoice not found in your account.");
        const consent = invoice.customer?._id ? await db.Consent.findOne({ user, customer: invoice.customer._id }) : null;
        return { invoice, consent };
    }
    async function enqueue(user, id, source = "manual") {
        const { invoice, consent } = await snapshot(user, id), config = getConfig();
        const reason = invoiceEligibility(invoice, consent) || (config.mode !== "dry-run" && String(user) !== config.ownerId ? "ACCOUNT_NOT_ASSIGNED" : null)
            || (config.mode !== "dry-run" && !config.sendingEnabled ? "SENDING_DISABLED" : null)
            || (config.mode === "test" && !config.testRecipients.includes(normalizeIndianNumber(invoice.customer.whatsappNumber)) ? "TEST_RECIPIENT_NOT_ALLOWED" : null);
        const data = { user, invoice: id, customer: invoice.customer?._id, invoiceNumber: invoice.invoiceNumber, recipient: normalizeIndianNumber(invoice.customer?.whatsappNumber) || "", mode: config.mode, source,
            phoneNumberId: config.phoneNumberId, businessAccountId: config.businessAccountId, templateName: config.templateName, templateLanguage: config.templateLanguage };
        if (reason) {
            const delivery = await db.Delivery.create({ ...data, status: "failed", outcome: "skipped", error: { code: reason, message: reason.replaceAll("_", " ") } });
            return { queued: false, code: reason, delivery };
        }
        try {
            return { queued: true, delivery: await db.Delivery.create({ ...data, dedupeKey: `${user}:${id}:${config.mode}`, status: "queued", outcome: "pending" }) };
        }
        catch (error) {
            if (error.code !== 11000)
                throw error;
            return { queued: false, code: "DUPLICATE_DELIVERY", delivery: await db.Delivery.findOne({ dedupeKey: `${user}:${id}:${config.mode}` }) };
        }
    }
    async function dispatch(id) {
        // Durable, atomic claim shared by automatic and manual requests and all worker processes.
        const job = await db.Delivery.findOneAndUpdate({ _id: id, status: "queued", outcome: "pending", dispatchStartedAt: { $exists: false } }, { $set: { dispatchStartedAt: new Date() } }, { returnDocument: "after" });
        if (!job)
            return;
        try {
            const config = getConfig();
            if (config.mode !== "dry-run" && (config.phoneNumberId !== job.phoneNumberId || config.businessAccountId !== job.businessAccountId || config.templateName !== job.templateName || config.templateLanguage !== job.templateLanguage))
                throw new WhatsAppError("CONFIGURATION_CHANGED", "Invoice delivery configuration changed. Reconcile before sending.");
            if (config.mode !== job.mode)
                throw new WhatsAppError("MODE_CHANGED", "Delivery mode changed. This job will not be sent.");
            if (config.mode !== "dry-run" && String(job.user) !== config.ownerId)
                throw new WhatsAppError("ACCOUNT_NOT_ASSIGNED", "Configured account does not belong to this invoice owner.");
            if (!await db.User.exists({ _id: job.user }))
                throw new WhatsAppError("OWNER_NOT_FOUND", "Invoice owner no longer exists.");
            const { invoice, consent } = await snapshot(job.user, job.invoice);
            const reason = invoiceEligibility(invoice, consent);
            if (reason)
                throw new WhatsAppError(reason, reason.replaceAll("_", " "));
            const company = await db.Company.findOne().lean();
            if (!company?.companyName)
                throw new WhatsAppError("COMPANY_REQUIRED", "Company settings are required to generate the GST PDF.");
            let generated;
            try {
                generated = await render(invoice, company);
            }
            catch {
                throw new WhatsAppError("PDF_GENERATION_FAILED", "GST invoice PDF could not be generated. No message was sent.");
            }
            const recipient = normalizeIndianNumber(invoice.customer.whatsappNumber);
            const invoiceVersion = String(invoice.updatedAt), customerSnapshot = JSON.stringify(invoice.customer);
            await db.Delivery.updateOne({ _id: job._id }, { $set: { pdf: generated.pdf, filename: generated.filename, pdfSha256: crypto.createHash("sha256").update(generated.pdf).digest("hex"), invoiceUpdatedAt: invoice.updatedAt, recipient } });
            const beforeSend = async () => {
                const latest = await snapshot(job.user, job.invoice);
                const blocked = invoiceEligibility(latest.invoice, latest.consent);
                if (blocked)
                    throw new WhatsAppError(blocked, blocked.replaceAll("_", " "));
                if (normalizeIndianNumber(latest.invoice.customer.whatsappNumber) !== recipient || String(latest.invoice.updatedAt) !== invoiceVersion || JSON.stringify(latest.invoice.customer) !== customerSnapshot)
                    throw new WhatsAppError("INVOICE_CHANGED", "Invoice/customer changed during PDF generation. No message was sent.");
            };
            const values = [invoice.customer.name, company.companyName, invoice.invoiceNumber, `INR ${Number(invoice.grandTotal).toFixed(2)}`].map(v => String(v).replace(/[\r\n\t]+/g, " ").slice(0, 300));
            const result = await transport({ recipient, pdf: generated.pdf, filename: generated.filename, values, callbackId: String(job._id), beforeSend }, { config });
            if (result.simulated)
                await db.Delivery.updateOne({ _id: job._id, status: "queued" }, { $set: { outcome: "simulated" } });
            else {
                await db.Delivery.updateOne({ _id: job._id }, { $set: { messageId: result.messageId, mediaId: result.mediaId, acceptedAt: new Date() } });
                await db.Delivery.updateOne({ _id: job._id, status: "queued" }, { $set: { outcome: "accepted" } });
            }
        }
        catch (error) {
            const known = error instanceof WhatsAppError, uncertain = !known || error.uncertain;
            await db.Delivery.updateOne({ _id: job._id, status: "queued" }, { $set: { status: uncertain ? "queued" : "failed", outcome: uncertain ? "uncertain" : "failed", error: { code: known ? error.code : "DELIVERY_UNCERTAIN", message: known ? error.message : "Delivery state is uncertain. Reconcile before retrying." }, ...(uncertain ? {} : { failedAt: new Date() }) } });
        }
        return db.Delivery.findOne({ _id: job._id, user: job.user });
    }
    return { enqueue, dispatch, snapshot };
}
module.exports = { createInvoiceDeliveryService, invoiceEligibility, ...createInvoiceDeliveryService() };
