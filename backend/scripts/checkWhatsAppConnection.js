const path = require("node:path");
const fs = require("node:fs");
// Parse without dotenv logging. Existing process environment takes precedence.
try {
    const values = require("dotenv").parse(fs.readFileSync(path.join(__dirname, "../.env")));
    for (const key of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_API_VERSION"]) {
        if (process.env[key] === undefined && values[key] !== undefined)
            process.env[key] = values[key];
    }
}
catch {
    // Missing/unreadable .env is handled as missing configuration by the diagnostic.
}
const { diagnosePhoneNumber } = require("../services/whatsappDiagnosticService");
async function main() {
    const result = await diagnosePhoneNumber();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = result.authentication === "succeeded" && result.phoneAccessible ? 0 : 1;
}
main().catch(() => { process.stdout.write('{"authentication":"unverified","error":{"code":"DIAGNOSTIC_FAILED","message":"Diagnostic failed safely. No messages were sent."}}\n'); process.exitCode = 1; });
