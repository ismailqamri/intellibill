const { getWhatsAppConfig } = require("./whatsapp");
function getInvoiceDeliveryConfig(env = process.env) {
    // A reminder production setting never enables this separate feature.
    return getWhatsAppConfig({ ...env, WHATSAPP_MODE: env.WHATSAPP_INVOICE_MODE || "dry-run",
        WHATSAPP_SENDING_ENABLED: env.WHATSAPP_INVOICE_SENDING_ENABLED || "false",
        WHATSAPP_TEMPLATE_NAME: env.WHATSAPP_INVOICE_TEMPLATE_NAME || "intellibill_invoice_delivery",
        WHATSAPP_TEMPLATE_LANGUAGE: env.WHATSAPP_INVOICE_TEMPLATE_LANGUAGE || "en" });
}
module.exports = { getInvoiceDeliveryConfig };
