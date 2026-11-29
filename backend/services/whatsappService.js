const { getWhatsAppConfig } = require("../config/whatsapp");
const { normalizeIndianNumber } = require("../utils/whatsapp");
class WhatsAppError extends Error {
    constructor(code, message, uncertain = false) { super(message); this.code = String(code); this.uncertain = uncertain; }
}
function providerError(code) {
    const messages = {
        131031: "Meta business account is locked. Resolve the account restriction with Meta; no automatic retry was made.",
        190: "Meta access token is invalid or expired.",
        132001: "The configured approved template or language is unavailable.",
        131030: "Recipient is not allowed for this Meta test account.",
        130429: "Meta rate limit reached. No automatic retry was made.",
    };
    return messages[code] || "Meta rejected the request. Review the error code in Meta before retrying.";
}
function buildTemplatePayload(recipient, values, config, callbackId) {
    return { messaging_product: "whatsapp", recipient_type: "individual", to: recipient, type: "template",
        biz_opaque_callback_data: String(callbackId),
        template: { name: config.templateName, language: { code: config.templateLanguage },
            components: [{ type: "body", parameters: values.map((text) => ({ type: "text", text })) }] } };
}
async function sendTemplate({ recipient, values, callbackId }, { config = getWhatsAppConfig(), fetchImpl = globalThis.fetch } = {}) {
    if (!normalizeIndianNumber(recipient))
        throw new WhatsAppError("INVALID_WHATSAPP_NUMBER", "A valid Indian WhatsApp mobile number is required.");
    if (config.mode === "dry-run")
        return { simulated: true }; // Never fabricate a Meta message ID or delivery status.
    if (!config.sendingEnabled)
        throw new WhatsAppError("SENDING_DISABLED", "Meta sending is disabled or configuration is incomplete.");
    if (config.mode === "test" && !config.testRecipients.includes(recipient))
        throw new WhatsAppError("TEST_RECIPIENT_NOT_ALLOWED", "Recipient is not in the server test allowlist.");
    let response;
    try {
        response = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
            method: "POST", headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
            body: JSON.stringify(buildTemplatePayload(recipient, values, config, callbackId)), signal: AbortSignal.timeout(15000), redirect: "error",
        });
    }
    catch {
        throw new WhatsAppError("DELIVERY_UNCERTAIN", "Network failure or timeout. Meta may have accepted the request; automatic retry is blocked to avoid duplicates.", true);
    }
    let body;
    try {
        body = await response.json();
    }
    catch {
        throw new WhatsAppError("DELIVERY_UNCERTAIN", "Meta response could not be read. Reconcile delivery before any retry.", true);
    }
    if (!response.ok || body.error) {
        const code = body.error?.code || response.status;
        throw new WhatsAppError(code, providerError(code)); // Never persist raw provider text or credentials.
    }
    const messageId = body.messages?.[0]?.id;
    if (typeof messageId !== "string" || !messageId.startsWith("wamid.") || messageId.length > 512) {
        throw new WhatsAppError("DELIVERY_UNCERTAIN", "Meta returned no usable message ID. Reconcile delivery before retrying.", true);
    }
    return { simulated: false, messageId };
}
async function checkConnection({ config = getWhatsAppConfig(), fetchImpl = globalThis.fetch } = {}) {
    if (config.mode === "dry-run" || config.mode === "disabled")
        throw new WhatsAppError("DRY_RUN", "Dry run does not contact Meta.");
    if (config.missing?.length)
        throw new WhatsAppError("CONFIGURATION_REQUIRED", "Complete server configuration first.");
    async function get(path) {
        let response, body;
        try {
            response = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${path}`, { headers: { Authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(15000), redirect: "error" });
            body = await response.json();
        }
        catch {
            throw new WhatsAppError("CONNECTION_CHECK_FAILED", "Meta connection could not be checked. No message was sent.");
        }
        if (!response.ok || body.error) {
            const code = body.error?.code || response.status;
            throw new WhatsAppError(code, providerError(code));
        }
        return body;
    }
    const phones = await get(`${config.businessAccountId}/phone_numbers?fields=id&limit=100`);
    if (!phones.data?.some((phone) => String(phone.id) === config.phoneNumberId))
        throw new WhatsAppError("PHONE_NOT_IN_ACCOUNT", "Configured phone was not found in this WhatsApp business account.");
    const templates = await get(`${config.businessAccountId}/message_templates?name=${encodeURIComponent(config.templateName)}&fields=name,status,language,parameter_format,components&limit=100`);
    const template = templates.data?.find((item) => item.name === config.templateName && item.language === config.templateLanguage && item.status === "APPROVED");
    const body = template?.components?.find((component) => component.type === "BODY");
    const placeholders = body?.text?.match(/\{\{\s*\d+\s*\}\}/g) || [];
    const parameters = [...new Set(placeholders.map((value) => Number(value.replace(/\D/g, ""))))].sort((a, b) => a - b);
    if (!template || template.parameter_format === "NAMED" || parameters.join(",") !== "1,2,3,4,5" || template.components.some((component) => !["BODY", "FOOTER"].includes(component.type))) {
        throw new WhatsAppError("TEMPLATE_NOT_READY", "An approved positional template with exactly five body parameters and no header/buttons is required.");
    }
    return { connectionStatus: "verified-configuration", note: "Meta read-only checks passed for the phone and template. Sending permission and delivery remain unverified." };
}
module.exports = { sendTemplate, buildTemplatePayload, checkConnection, WhatsAppError };
