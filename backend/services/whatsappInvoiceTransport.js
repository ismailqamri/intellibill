const { getInvoiceDeliveryConfig } = require("../config/whatsappInvoiceDelivery");
const { normalizeIndianNumber } = require("../utils/whatsapp");
const { WhatsAppError } = require("./whatsappService");
function documentPayload(recipient, mediaId, filename, values, callbackId, config) {
    return { messaging_product: "whatsapp", to: recipient, type: "template", biz_opaque_callback_data: `invoice:${callbackId}`,
        template: { name: config.templateName, language: { code: config.templateLanguage }, components: [
                { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename } }] },
                { type: "body", parameters: values.map(text => ({ type: "text", text })) }
            ] } };
}
async function sendInvoiceDocument({ recipient, pdf, filename, values, callbackId, beforeSend = async () => { } }, { config = getInvoiceDeliveryConfig(), fetchImpl = globalThis.fetch } = {}) {
    if (!normalizeIndianNumber(recipient))
        throw new WhatsAppError("INVALID_NUMBER", "A valid customer WhatsApp number is required.");
    if (!Buffer.isBuffer(pdf) || !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")) || pdf.length > 5 * 1024 * 1024)
        throw new WhatsAppError("INVALID_PDF", "A generated PDF under 5 MB is required.");
    if (config.mode === "dry-run") {
        await beforeSend();
        return { simulated: true };
    }
    if (!config.sendingEnabled)
        throw new WhatsAppError("SENDING_DISABLED", "Invoice sending is disabled or configuration is incomplete.");
    if (config.mode === "test" && !config.testRecipients.includes(recipient))
        throw new WhatsAppError("TEST_RECIPIENT_NOT_ALLOWED", "Recipient is not in the server test allowlist.");
    async function request(path, options, uncertain) {
        let response, body;
        try {
            response = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${path}`, { ...options, signal: AbortSignal.timeout(15000), redirect: "error" });
            body = await response.json();
        }
        catch {
            throw new WhatsAppError(uncertain ? "DELIVERY_UNCERTAIN" : "MEDIA_UPLOAD_FAILED", uncertain ? "Message acceptance is uncertain. Automatic resend is blocked." : "PDF upload failed. No message request was made.", uncertain);
        }
        if (!response.ok || body.error) {
            const code = String(body.error?.code || response.status);
            throw new WhatsAppError(code, code === "131031" ? "Meta business account is locked. Resolve the restriction with Meta." : "Meta rejected invoice delivery. Review the error code; no automatic retry was made.");
        }
        return body;
    }
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([pdf], { type: "application/pdf" }), filename);
    const upload = await request(`${config.phoneNumberId}/media`, { method: "POST", headers: { Authorization: `Bearer ${config.accessToken}` }, body: form }, false);
    if (typeof upload.id !== "string" || !/^\d{1,100}$/.test(upload.id))
        throw new WhatsAppError("MEDIA_UPLOAD_FAILED", "Meta returned no usable PDF media ID. No message request was made.");
    // Recheck consent/cancellation after upload, immediately before customer messaging.
    await beforeSend();
    const body = await request(`${config.phoneNumberId}/messages`, { method: "POST", headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(documentPayload(recipient, upload.id, filename, values, callbackId, config)) }, true);
    const messageId = body.messages?.[0]?.id;
    if (typeof messageId !== "string" || !messageId.startsWith("wamid.") || messageId.length > 512)
        throw new WhatsAppError("DELIVERY_UNCERTAIN", "Meta returned no usable message ID. Reconcile before retrying.", true);
    return { simulated: false, messageId, mediaId: upload.id };
}
module.exports = { sendInvoiceDocument, documentPayload };
