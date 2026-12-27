const { normalizeIndianNumber } = require("./whatsapp");

function sanitizeField(value, maxLen = 200) {
  if (value === undefined || value === null) return "";
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function formatInr(amount) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? num : 0;
  return `₹${safe.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatIstDate(value) {
  if (!value) return "Not specified";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Not specified";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

function resolveBuyerRecipient(invoice) {
  const candidates = [
    invoice?.customer?.whatsappNumber,
    invoice?.customer?.phone,
    invoice?.customerPhone,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeIndianNumber(candidate);
    if (normalized) return normalized;
  }
  return null;
}

function isInvoiceOverdue(invoice, now = new Date()) {
  if (!invoice?.dueDate) return false;
  if (!Number.isFinite(Number(invoice.balanceAmount)) || Number(invoice.balanceAmount) <= 0) {
    return false;
  }
  const due = new Date(invoice.dueDate);
  if (Number.isNaN(due.getTime())) return false;
  const dueEnd = new Date(due.getTime());
  dueEnd.setHours(23, 59, 59, 999);
  return now.getTime() > dueEnd.getTime();
}

function formatInvoiceCaption({ invoice, company }) {
  const customerName = sanitizeField(
    invoice?.customer?.name || invoice?.customerName || "Valued Customer",
    120
  );
  const businessName = sanitizeField(company?.companyName || "IntelliBill", 120);
  const invoiceNumber = sanitizeField(invoice?.invoiceNumber || "Invoice", 80);
  const grandTotal = formatInr(invoice?.grandTotal);
  const paidAmount = formatInr(invoice?.paidAmount);
  const balance = Number(invoice?.balanceAmount || 0);
  const statusLine =
    balance <= 0 || invoice?.paymentStatus === "PAID"
      ? "Payment Status: Paid in Full"
      : `Paid: ${paidAmount} | Balance Due: ${formatInr(balance)}`;

  const lines = [
    `Hello ${customerName},`,
    "",
    `Thank you for your business with *${businessName}*.`,
    `Please find your GST Tax Invoice PDF attached.`,
    "",
    `*Invoice No:* ${invoiceNumber}`,
    `*Invoice Date:* ${formatIstDate(invoice?.invoiceDate || invoice?.createdAt)}`,
    `*Grand Total:* ${grandTotal}`,
    statusLine,
  ];

  if (balance > 0 && invoice?.dueDate) {
    lines.push(`*Due Date:* ${formatIstDate(invoice.dueDate)}`);
  }

  const upiId = sanitizeField(company?.upiId, 100);
  if (balance > 0 && upiId) {
    lines.push(`*UPI ID:* ${upiId}`);
  }

  const phone = sanitizeField(company?.phone, 40);
  if (phone) {
    lines.push("", `For any queries, contact us at ${phone}.`);
  }

  lines.push("", `Regards,`, businessName);
  return lines.join("\n");
}

function formatReminderMessage({ invoice, businessName, company, now = new Date() }) {
  const customerName = sanitizeField(
    invoice?.customer?.name || invoice?.customerName || "Valued Customer",
    120
  );
  const senderName = sanitizeField(
    businessName || company?.companyName || "IntelliBill",
    120
  );
  const invoiceNumber = sanitizeField(invoice?.invoiceNumber || "Invoice", 80);
  const outstanding = formatInr(invoice?.balanceAmount);
  const dueDateText = formatIstDate(invoice?.dueDate);
  const overdue = isInvoiceOverdue(invoice, now);

  const lines = [
    `Hello ${customerName},`,
    "",
    overdue
      ? `This is a polite overdue payment reminder from *${senderName}*.`
      : `This is a friendly payment reminder from *${senderName}*.`,
    "",
    `*Invoice No:* ${invoiceNumber}`,
    `*Pending Amount:* ${outstanding}`,
    `*Due Date:* ${dueDateText}${overdue ? " (Overdue)" : ""}`,
  ];

  const upiId = sanitizeField(company?.upiId, 100);
  if (upiId) {
    lines.push(`*Pay via UPI:* ${upiId}`);
  }

  lines.push(
    "",
    "Kindly clear the pending balance at your earliest convenience. If you have already paid, please ignore this message.",
    "",
    `Thank you,`,
    senderName
  );

  return lines.join("\n");
}

function buildClickToChatUrl(recipient, text) {
  const normalized = normalizeIndianNumber(recipient);
  if (!normalized) return null;
  const encoded = encodeURIComponent(String(text || ""));
  return `https://wa.me/${normalized}?text=${encoded}`;
}

module.exports = {
  sanitizeField,
  formatInr,
  formatIstDate,
  resolveBuyerRecipient,
  isInvoiceOverdue,
  formatInvoiceCaption,
  formatReminderMessage,
  buildClickToChatUrl,
};
