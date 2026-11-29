// Read-only phone access diagnostic. Deliberately imports no senders, queues or schedulers.
function safeText(value, token) {
    if (typeof value !== "string")
        return "Meta returned an error without a readable message.";
    let text = value;
    if (token) {
        for (const secret of new Set([token, encodeURIComponent(token), Buffer.from(token).toString("base64")])) {
            if (secret)
                text = text.split(secret).join("[REDACTED]");
        }
    }
    return text.replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
        .replace(/(access_token\s*[=:]\s*)[^\s&"',;]+/gi, "$1[REDACTED]")
        .replace(/\bEAA[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]")
        .replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 600);
}
function numericCode(value) {
    return /^(?:0|[1-9]\d{0,14})$/.test(String(value)) ? String(value) : null;
}
async function diagnosePhoneNumber({ env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
    const token = typeof env.WHATSAPP_ACCESS_TOKEN === "string" ? env.WHATSAPP_ACCESS_TOKEN.trim() : "";
    const rawId = typeof env.WHATSAPP_PHONE_NUMBER_ID === "string" ? env.WHATSAPP_PHONE_NUMBER_ID.trim() : "";
    const phoneNumberId = /^\d{1,100}$/.test(rawId) && rawId !== token ? rawId : null;
    const apiVersion = env.WHATSAPP_API_VERSION || "v27.0";
    const result = { checkedAt: now().toISOString(), requestMade: false, authentication: "unverified", phoneAccessible: null,
        phoneNumberId, returnedPhoneNumberId: null, displayPhoneNumber: null, verifiedName: null,
        apiVersion: /^v\d+\.\d+$/.test(apiVersion) ? apiVersion : null, httpStatus: null, error: null,
        note: "This read-only check does not verify permission to send messages, template approval, business verification, or delivery." };
    const missing = [];
    if (!token)
        missing.push("WHATSAPP_ACCESS_TOKEN");
    if (!rawId)
        missing.push("WHATSAPP_PHONE_NUMBER_ID");
    if (missing.length)
        return { ...result, error: { code: "CONFIGURATION_MISSING", message: `Missing backend environment variables: ${missing.join(", ")}.` } };
    if (!phoneNumberId || !result.apiVersion || /[\s\u0000-\u001f\u007f]/.test(token))
        return { ...result, error: { code: "CONFIGURATION_INVALID", message: "Phone number ID, API version or token format is invalid. Values are not displayed." } };
    let response, body;
    try {
        result.requestMade = true;
        response = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}?fields=id,display_phone_number,verified_name`, {
            method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
            signal: AbortSignal.timeout(10000), redirect: "error", cache: "no-store",
        });
        result.httpStatus = response.status;
        body = await response.json();
    }
    catch {
        return { ...result, error: { code: "REQUEST_FAILED", message: "Meta could not be reached or its response could not be read. Authentication and phone access remain unverified." } };
    }
    if (!response.ok || body?.error) {
        const error = body?.error;
        const code = numericCode(error?.code);
        return { ...result, authentication: code === "190" || response.status === 401 ? "failed" : "unverified", phoneAccessible: false,
            error: { code: code || `HTTP_${response.status}`, subcode: numericCode(error?.error_subcode), message: error ? safeText(error.message, token) : "Meta rejected the request without a readable API error." } };
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || String(body.id) !== phoneNumberId) {
        return { ...result, error: { code: "UNEXPECTED_RESPONSE", message: "Meta did not return the requested phone number ID. Authentication and phone access remain unverified." } };
    }
    return { ...result, authentication: "succeeded", phoneAccessible: true, returnedPhoneNumberId: phoneNumberId,
        displayPhoneNumber: typeof body.display_phone_number === "string" ? safeText(body.display_phone_number, token) : null,
        verifiedName: typeof body.verified_name === "string" ? safeText(body.verified_name, token) : null };
}
module.exports = { diagnosePhoneNumber, safeText };
