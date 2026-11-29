// Read at call time so dotenv may load after modules are imported.
function getWhatsAppConfig(env = process.env) {
    const mode = env.WHATSAPP_MODE || "dry-run";
    const validMode = ["dry-run", "test", "production"].includes(mode);
    const required = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_API_VERSION", "WHATSAPP_TEMPLATE_NAME", "WHATSAPP_TEMPLATE_LANGUAGE", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_OWNER_ID"];
    const missing = required.filter((key) => !env[key]);
    if (env.WHATSAPP_API_VERSION && !/^v\d+\.\d+$/.test(env.WHATSAPP_API_VERSION))
        missing.push("valid WHATSAPP_API_VERSION");
    for (const key of ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID"]) {
        if (env[key] && !/^\d+$/.test(env[key]))
            missing.push(`valid ${key}`);
    }
    if (env.WHATSAPP_OWNER_ID && !/^[a-f\d]{24}$/i.test(env.WHATSAPP_OWNER_ID))
        missing.push("valid WHATSAPP_OWNER_ID");
    if (env.WHATSAPP_TEMPLATE_NAME && !/^[a-z0-9_]{1,512}$/.test(env.WHATSAPP_TEMPLATE_NAME))
        missing.push("valid WHATSAPP_TEMPLATE_NAME");
    if (env.WHATSAPP_TEMPLATE_LANGUAGE && !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(env.WHATSAPP_TEMPLATE_LANGUAGE))
        missing.push("valid WHATSAPP_TEMPLATE_LANGUAGE");
    const testRecipients = (env.WHATSAPP_TEST_RECIPIENTS || "").split(",").map((n) => n.trim().replace(/^\+/, "")).filter((n) => /^91[6-9]\d{9}$/.test(n));
    if (mode === "test" && !testRecipients.length)
        missing.push("WHATSAPP_TEST_RECIPIENTS");
    return {
        mode: validMode ? mode : "disabled", missing,
        sendingEnabled: validMode && ["test", "production"].includes(mode) && env.WHATSAPP_SENDING_ENABLED === "true" && !missing.length,
        schedulerEnabled: env.WHATSAPP_SCHEDULER_ENABLED === "true",
        ownerId: env.WHATSAPP_OWNER_ID || "",
        accessToken: env.WHATSAPP_ACCESS_TOKEN || "",
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "",
        businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID || "",
        apiVersion: env.WHATSAPP_API_VERSION || "",
        appSecret: env.WHATSAPP_APP_SECRET || "",
        verifyToken: env.WHATSAPP_VERIFY_TOKEN || "",
        templateName: env.WHATSAPP_TEMPLATE_NAME || "intellibill_payment_reminder",
        templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE || "en",
        testRecipients,
    };
}
function publicConnection(config) {
    return { mode: config.mode, sendingEnabled: config.sendingEnabled, schedulerEnabled: config.schedulerEnabled,
        configured: config.missing.length === 0, missing: config.missing,
        connectionStatus: "not-verified", templateName: config.templateName, templateLanguage: config.templateLanguage,
        note: config.mode === "dry-run" ? "Dry run only. No messages leave IntelliBill." : "Configuration is not proof of Meta account access or delivery. Error 131031 requires resolution with Meta." };
}
module.exports = { getWhatsAppConfig, publicConnection };
