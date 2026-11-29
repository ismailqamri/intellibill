const crypto = require("node:crypto");
function normalizeIndianNumber(value) {
    if (typeof value !== "string" || !/^[+\d\s()-]+$/.test(value.trim()))
        return null;
    let digits = value.replace(/\D/g, "");
    if (digits.length === 11 && digits.startsWith("0"))
        digits = digits.slice(1);
    if (digits.length === 10)
        digits = `91${digits}`;
    return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
}
function localClock(now, timezone = "Asia/Kolkata") {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map(({ type, value }) => [type, value]));
    return { date: `${p.year}-${p.month}-${p.day}`, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
}
function minutes(value) { const [h, m] = value.split(":").map(Number); return h * 60 + m; }
function inBusinessHours(settings, now = new Date()) {
    const local = localClock(now, settings.timezone);
    return local.minutes >= minutes(settings.businessStart) && local.minutes < minutes(settings.businessEnd);
}
function weeklySlot(settings, now = new Date()) {
    const local = localClock(now, settings.timezone);
    // A missed day is not silently sent on a different day. Same-day catch-up is allowed.
    return local.weekday === settings.weekday && local.minutes >= minutes(settings.reminderTime) && inBusinessHours(settings, now);
}
function weekKey(now = new Date(), timezone = "Asia/Kolkata") {
    const clock = localClock(now, timezone);
    const monday = new Date(`${clock.date}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((clock.weekday + 6) % 7));
    return monday.toISOString().slice(0, 10);
}
function eligibility(invoice, contact) {
    if (!invoice)
        return "INVOICE_NOT_FOUND";
    if (invoice.status === "CANCELLED" || invoice.cancelledAt || invoice.cancelled === true)
        return "INVOICE_CANCELLED";
    if (!Number.isFinite(Number(invoice.balanceAmount)) || Number(invoice.balanceAmount) <= 0 || invoice.paymentStatus === "PAID")
        return "INVOICE_PAID";
    if (!invoice.customer || typeof invoice.customer !== "object" || !invoice.customer.name)
        return "CUSTOMER_REQUIRED";
    if (!contact?.optedIn || contact.optedOutAt)
        return "CONSENT_REQUIRED";
    if (!normalizeIndianNumber(invoice.customer.whatsappNumber))
        return "INVALID_WHATSAPP_NUMBER";
    if (contact.recipient !== normalizeIndianNumber(invoice.customer.whatsappNumber))
        return "NUMBER_CHANGED_RECONSENT_REQUIRED";
    return null;
}
function signatureValid(raw, signature, secret) {
    if (!secret || !Buffer.isBuffer(raw) || !/^sha256=[a-f\d]{64}$/i.test(signature || ""))
        return false;
    const expected = crypto.createHmac("sha256", secret).update(raw).digest();
    return crypto.timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}
function templateValues(invoice, businessName) {
    return [invoice.customer.name, businessName, invoice.invoiceNumber,
        `INR ${Number(invoice.balanceAmount).toFixed(2)}`,
        invoice.dueDate ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).format(new Date(invoice.dueDate)) : "Not specified"]
        .map((value) => String(value).replace(/[\r\n\t]+/g, " ").trim().slice(0, 300));
}
const allowedPriorStatuses = { sent: ["queued"], delivered: ["queued", "sent", "failed"], read: ["queued", "sent", "delivered", "failed"], failed: ["queued", "sent"] };
module.exports = { normalizeIndianNumber, localClock, inBusinessHours, weeklySlot, weekKey, eligibility, signatureValid, templateValues, allowedPriorStatuses };
