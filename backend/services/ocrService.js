const fs = require("fs");
const { purchaseLineAmounts, purchaseTotals } = require("../../frontend/src/lib/purchaseMath.mjs");
const Tesseract = require("tesseract.js");

/**
 * Clean and normalize text lines
 */
function cleanLines(text) {
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function toMoney(value) {
  if (value === undefined || value === null || value === "") return 0;
  const cleaned = String(value).replace(/[^\d.-]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function normalizeChargeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isAdditionalChargeName(name) {
  const normalized = normalizeChargeText(name);
  if (!normalized) return false;

  const chargePatterns = [
    /\bfr(?:ei|ie|e)?ght\b/,
    /\btransport(?:ation)?\b/,
    /\bcarriage\b/,
    /\bloading\b/,
    /\bunloading\b/,
    /\bpacking\b/,
    /\bdelivery\b/,
    /\bshipping\b/,
    /\bhandling\b/,
    /\bcourier\b/,
    /\blogistics?\b/,
    /\bhamali\b/,
  ];

  return chargePatterns.some((pattern) => pattern.test(normalized));
}

function makeValidationStatus(normalized) {
  const itemsSubtotal = toMoney(
    normalized.items.reduce((sum, item) => sum + toMoney(item.amount), 0)
  );
  const chargesSubtotal = toMoney(
    normalized.additionalCharges.reduce(
      (sum, charge) => sum + toMoney(charge.amount),
      0
    )
  );
  const taxableTotal = toMoney(itemsSubtotal + chargesSubtotal);
  const totals = purchaseTotals(normalized.items,
    normalized.additionalCharges.map(charge => ({ ...charge, taxTreatment: "taxable" })),
    normalized.igst ? "inter" : "intra", normalized.roundOff);
  const calculatedTax = totals.totalTax;
  const extractedTax = toMoney(
    normalized.cgst + normalized.sgst + normalized.igst
  );
  const extractedTaxable = toMoney(normalized.subtotal);
  const calculatedTotal = totals.grandTotal;
  const totalDifference = toMoney(calculatedTotal - toMoney(normalized.total));

  return {
    itemsSubtotal,
    chargesSubtotal,
    taxableTotal,
    calculatedTax,
    extractedTax,
    calculatedTotal,
    totalDifference,
    matches: {
      taxable:
        extractedTaxable === 0 ||
        Math.abs(taxableTotal - extractedTaxable) < 0.005,
      tax:
        extractedTax === 0 || Math.abs(calculatedTax - extractedTax) < 0.005,
      total:
        normalized.total === 0 ||
        Math.abs(totalDifference) < 0.005,
    },
  };
}

/**
 * Normalize Date into YYYY-MM-DD if possible
 */
function normalizeDate(rawDate) {
  if (!rawDate) return "";

  const trimmed = rawDate.trim();

  // Pattern DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (dmyMatch) {
    let day = dmyMatch[1].padStart(2, "0");
    let month = dmyMatch[2].padStart(2, "0");
    let year = dmyMatch[3];
    if (year.length === 2) year = `20${year}`;
    if (Number(month) <= 12 && Number(day) <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  // Pattern YYYY-MM-DD
  const ymdMatch = trimmed.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, "0");
    const day = ymdMatch[3].padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // Month name pattern (e.g., 5-Sep-2023 or 15 Jan 2024)
  const monthNameMatch = trimmed.match(
    /^(\d{1,2})[\s\-\/]([A-Za-z]{3,9})[\s\-\/](\d{2,4})$/
  );
  if (monthNameMatch) {
    const day = monthNameMatch[1].padStart(2, "0");
    let year = monthNameMatch[3];
    if (year.length === 2) year = `20${year}`;
    const monthStr = monthNameMatch[2].toLowerCase();
    const months = {
      jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
      jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
    };
    for (const [key, val] of Object.entries(months)) {
      if (monthStr.startsWith(key)) {
        return `${year}-${val}-${day}`;
      }
    }
  }

  return trimmed;
}

/**
 * Extract text from file (image or PDF)
 */
async function extractRawText(fileInput, mimeType) {
  let buffer;

  if (Buffer.isBuffer(fileInput)) {
    buffer = fileInput;
  } else if (typeof fileInput === "string" && fs.existsSync(fileInput)) {
    buffer = fs.readFileSync(fileInput);
  } else {
    throw new Error("Invalid file input: must be buffer or existing file path");
  }

  const isPdf =
    mimeType === "application/pdf" ||
    (typeof fileInput === "string" && fileInput.toLowerCase().endsWith(".pdf")) ||
    (buffer.length >= 4 && buffer.slice(0, 4).toString() === "%PDF");

  if (isPdf) {
    try {
      const pdfLib = require("pdf-parse");
      const PDFParseClass = pdfLib.PDFParse || pdfLib;
      if (typeof PDFParseClass === "function" && PDFParseClass.prototype?.getText) {
        const parser = new PDFParseClass({ data: buffer });
        const res = await parser.getText().finally(() => parser.destroy?.());
        if (res && res.text && res.text.trim().length > 10) {
          return res.text;
        }
      } else if (typeof pdfLib === "function") {
        const res = await pdfLib(buffer);
        if (res && res.text && res.text.trim().length > 10) {
          return res.text;
        }
      }
    } catch (pdfErr) {
      console.warn("PDF text parse error:", pdfErr.message);
    }

    throw new Error(
      "Could not extract readable text from this PDF invoice. If it is a scanned document without embedded text, please upload as an image (JPG/PNG)."
    );
  }

  // For images (PNG, JPG, WEBP, etc.)
  try {
    const worker = await Tesseract.createWorker("eng");
    try {
      const first = (await worker.recognize(buffer)).data.text || "";
      const score = text => {
        const bill = parseInvoiceText(text);
        const complete = bill.items.filter(row => !row.needsReviewFields.length).length;
        return complete * 2 + Number(bill.hasPrintedTotal && bill.validation.matches.total);
      };
      // Grid rules can cause block segmentation to lose the bottom total.
      // Try row-oriented segmentation only when the first pass is incomplete.
      const initial = parseInvoiceText(first);
      if (initial.items.length && initial.hasPrintedTotal && initial.validation.matches.total &&
          initial.items.every(item => !item.needsReviewFields.length)) return first;
      try {
        await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_COLUMN });
        const second = (await worker.recognize(buffer)).data.text || "";
        return score(second) > score(first) ? second : first;
      } catch {
        return first;
      }
    } finally {
      await worker.terminate();
    }
  } catch (imgErr) {
    console.error("Tesseract recognition error:", imgErr.message);
    throw new Error(
      "Could not recognize text from this image. Please ensure the invoice is well-lit and legible."
    );
  }
}

/**
 * Parse raw invoice text into normalized structured data
 */
function parseInvoiceText(rawText) {
  const lines = cleanLines(rawText);

  const normalized = {
    supplier: {
      name: "",
      gstin: "",
      phone: "",
      address: "",
    },
    invoiceNumber: "",
    invoiceDate: "",
    items: [],
    additionalCharges: [],
    subtotal: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    roundOff: 0,
    total: 0,
    validation: null,
  };

  const gstRegex = /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}[Zz][0-9A-Z]{1}\b/;
  const phoneRegex = /(?:(?:\+|0{0,2})91[\s-]?)?[6-9]\d{9}\b/;
  const landlineRegex = /\b0\d{2,4}[\s-]?\d{6,8}\b/;
  const dateRegex = /\b(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}|\d{1,2}[\s\-\/](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s\-\/]\d{2,4})\b/i;

  const headerIgnoreWords = [
    "tax invoice",
    "retail invoice",
    "tax-invoice",
    "bill of supply",
    "cash memo",
    "original for recipient",
    "duplicate for supplier",
    "triplicate for transporter",
    "proforma invoice",
    "commercial invoice",
    "invoice",
    "gst invoice",
  ];

  // Divide into supplier lines vs buyer lines
  let supplierLines = [];
  let inSupplierZone = true;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (
      lower.startsWith("buyer") ||
      lower.startsWith("bill to") ||
      lower.startsWith("billed to") ||
      lower.startsWith("details of receiver") ||
      lower.startsWith("consignee")
    ) {
      inSupplierZone = false;
      break;
    }
    if (inSupplierZone) {
      supplierLines.push(line);
    }
  }

  if (supplierLines.length === 0) {
    supplierLines = lines.slice(0, 10);
  }

  // 1. Supplier GSTIN
  for (const line of supplierLines) {
    const match = line.match(gstRegex);
    if (match) {
      normalized.supplier.gstin = match[0].toUpperCase();
      break;
    }
  }
  if (!normalized.supplier.gstin) {
    for (const line of lines) {
      const match = line.match(gstRegex);
      if (match) {
        normalized.supplier.gstin = match[0].toUpperCase();
        break;
      }
    }
  }

  // 2. Supplier Phone
  for (const line of supplierLines) {
    const match = line.match(phoneRegex) || line.match(landlineRegex);
    if (match) {
      const digits = match[0].replace(/\D/g, "");
      normalized.supplier.phone = digits.slice(-10);
      break;
    }
  }
  if (!normalized.supplier.phone) {
    for (const line of lines.slice(0, 15)) {
      const match = line.match(phoneRegex) || line.match(landlineRegex);
      if (match) {
        const digits = match[0].replace(/\D/g, "");
        normalized.supplier.phone = digits.slice(-10);
        break;
      }
    }
  }

  // 3. Supplier Name
  for (const line of supplierLines) {
    const lower = line.toLowerCase().trim();
    if (headerIgnoreWords.some((w) => lower === w || lower.startsWith(w + " -"))) continue;
    if (line.match(gstRegex) || line.match(phoneRegex)) continue;
    if (lower.startsWith("state") || lower.startsWith("e-mail") || lower.startsWith("contact") || lower.startsWith("d.no")) continue;

    const prefixMatch = line.match(/(?:sold\s*by|supplier|m\/s|messrs)[\s.:]+(.+)/i);
    if (prefixMatch && prefixMatch[1].trim().length > 2) {
      normalized.supplier.name = prefixMatch[1].trim().replace(/[^\w\s&.,()-]/g, "");
      break;
    }

    if (!normalized.supplier.name && line.length >= 3 && line.length <= 80) {
      normalized.supplier.name = line
        .replace(/\binvoice\s*no\.?\s*dated\b.*$/i, "")
        .replace(/[^\w\s&.,()-]/g, "")
        .trim();
      break;
    }
  }

  // 4. Supplier Address
  const addrList = [];
  for (const line of supplierLines) {
    const lower = line.toLowerCase();
    if (
      line !== normalized.supplier.name &&
      !line.match(gstRegex) &&
      !headerIgnoreWords.includes(lower) &&
      !lower.startsWith("contact") &&
      !lower.startsWith("e-mail") &&
      (lower.includes("road") ||
        lower.includes("street") ||
        lower.includes("nagar") ||
        lower.includes("bunder") ||
        lower.includes("estate") ||
        lower.includes("industrial") ||
        lower.includes("plot") ||
        lower.includes("floor") ||
        lower.includes("d.no") ||
        /\b\d{6}\b/.test(line))
    ) {
      addrList.push(line);
    }
  }
  if (addrList.length > 0) {
    normalized.supplier.address = addrList.slice(0, 3).join(", ");
  }

  // 5. Invoice Number
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (
      lower.includes("invoice no") ||
      lower.startsWith("inv no") ||
      lower.startsWith("bill no") ||
      lower === "invoice no." ||
      lower.startsWith("invoice #") ||
      lower.startsWith("bill #")
    ) {
      const inlineMatch = line.match(/(?:invoice\s*no\.?|inv\s*no\.?|bill\s*no\.?)[\s.:#№-]*([A-Za-z0-9\-_/]+)/i);
      if (inlineMatch && inlineMatch[1] && inlineMatch[1].length > 1 && !["date", "dated"].includes(inlineMatch[1].toLowerCase())) {
        normalized.invoiceNumber = inlineMatch[1];
        break;
      }
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1].trim();
        const nextInvoiceMatch = nextLine.match(/\b([A-Za-z0-9]+\/[A-Za-z0-9]+-[A-Za-z0-9]+)\b/);
        if (nextInvoiceMatch) {
          normalized.invoiceNumber = nextInvoiceMatch[1];
          const nextDateMatch =
            nextLine.match(/\b(\d{1,2}[\s\-\/](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s\-\/]\d{2,4})\b/i) ||
            nextLine.match(dateRegex);
          if (nextDateMatch && !normalized.invoiceDate) {
            normalized.invoiceDate = normalizeDate(nextDateMatch[1]);
          }
          break;
        }
        if (
          nextLine &&
          !nextLine.toLowerCase().startsWith("dated") &&
          !nextLine.toLowerCase().startsWith("mode") &&
          !nextLine.toLowerCase().startsWith("delivery")
        ) {
          normalized.invoiceNumber = nextLine;
          break;
        }
      }
    }
  }

  if (!normalized.invoiceNumber) {
    for (const line of lines) {
      const match = line.match(/(?:invoice|inv|bill)\s*(?:no\.?|#|number)?[\s.:#№-]+([A-Za-z0-9][A-Za-z0-9\-_/]{2,20})/i);
      if (match && match[1] && !["date", "dated", "original", "tax"].includes(match[1].toLowerCase())) {
        normalized.invoiceNumber = match[1];
        break;
      }
    }
  }

  // 6. Invoice Date
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (
      lower.startsWith("dated") ||
      lower.startsWith("date") ||
      lower.startsWith("invoice date") ||
      lower.startsWith("bill date")
    ) {
      const inlineMatch = line.match(dateRegex);
      if (inlineMatch) {
        normalized.invoiceDate = normalizeDate(inlineMatch[1]);
        break;
      }
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1].trim();
        const nextMatch = nextLine.match(dateRegex);
        if (nextMatch) {
          normalized.invoiceDate = normalizeDate(nextMatch[1]);
          break;
        }
      }
    }
  }

  if (!normalized.invoiceDate) {
    for (const line of lines) {
      if (line.toLowerCase().includes("d.no") || line.toLowerCase().includes("road") || line.toLowerCase().includes("plot")) {
        continue;
      }
      const match = line.match(dateRegex);
      if (match) {
        normalized.invoiceDate = normalizeDate(match[1]);
        break;
      }
    }
  }

  // 7. Taxes & Totals
  for (const line of lines) {
    const lower = line.toLowerCase();

    if ((lower.includes("cgst") || lower.includes("central tax")) && !lower.includes("rate")) {
      const amounts = line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g);
      if (amounts) {
        const lastNum = parseFloat(amounts[amounts.length - 1].replace(/[^\d.]/g, ""));
        if (!isNaN(lastNum) && lastNum > 0) normalized.cgst = lastNum;
      }
    }

    if ((lower.includes("sgst") || lower.includes("state tax") || lower.includes("utgst")) && !lower.includes("rate")) {
      const amounts = line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g);
      if (amounts) {
        const lastNum = parseFloat(amounts[amounts.length - 1].replace(/[^\d.]/g, ""));
        if (!isNaN(lastNum) && lastNum > 0) normalized.sgst = lastNum;
      }
    }

    if ((lower.includes("igst") || lower.includes("integrated tax")) && !lower.includes("rate")) {
      const amounts = line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g);
      if (amounts) {
        const lastNum = parseFloat(amounts[amounts.length - 1].replace(/[^\d.]/g, ""));
        if (!isNaN(lastNum) && lastNum > 0) normalized.igst = lastNum;
      }
    }
  }

  const taxSum = (normalized.cgst || 0) + (normalized.sgst || 0) + (normalized.igst || 0);

  for (const line of lines) {
    const lower = line.toLowerCase();

    if (
      /^total[:\s]/.test(lower) ||
      lower.includes("grand total") ||
      lower.includes("net total") ||
      lower.includes("invoice value")
    ) {
      if (!lower.includes("tax amount") && !lower.includes("hsn")) {
        const amounts = line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g);
        if (amounts?.length === 1) {
          const candidate = parseFloat(amounts[0].replace(/[^\d.]/g, ""));
          if (!isNaN(candidate) && candidate > taxSum && candidate > normalized.total) {
            normalized.total = candidate;
          }
        }
      }
    }

    if (
      lower.includes("sub total") ||
      lower.includes("subtotal") ||
      lower.includes("taxable value") ||
      lower.includes("taxable amount")
    ) {
      const amounts = line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g);
      if (amounts?.length === 1) {
        normalized.subtotal = toMoney(amounts[0]);
      }
    }

    if (lower.includes("round")) {
      const roundMatch = line.match(/\(?-?\)?\s*\d+(?:,\d+)*(?:\.\d{1,2})/g);
      if (roundMatch) {
        const lastRaw = roundMatch[roundMatch.length - 1];
        const isNegative =
          /[−–]|\(\d+\.\d+\)/.test(line) ||
          /-\s*\)?\d|\(-\)|\(-/.test(line) ||
          /less\s*:/i.test(line);
        const amount = toMoney(lastRaw);
        normalized.roundOff = isNegative ? -Math.abs(amount) : amount;
      }
    }
  }

  // 8. Line Items Extraction
  let inItemSection = false;
  let itemSectionLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (
      !inItemSection &&
      (lower.includes("description") ||
        lower.includes("particulars") ||
        lower.includes("item name") ||
        lower.includes("sl description") ||
        (lower.includes("hsn") && lower.includes("qty")))
    ) {
      inItemSection = true;
      continue;
    }

    if (
      inItemSection &&
      (lower.includes("sub total") ||
        lower.includes("subtotal") ||
        lower.includes("grand total") ||
        lower.startsWith("total ") ||
        lower.startsWith("total:") ||
        lower.startsWith("total\t") ||
        lower.includes("taxable value") ||
        lower.includes("output cgst") ||
        lower.includes("output sgst") ||
        lower.includes("output igst") ||
        lower.includes("cgst @") ||
        lower.includes("sgst @") ||
        lower.includes("igst @") ||
        lower.includes("less :") ||
        lower.includes("amount in words") ||
        lower.includes("declaration") ||
        lower.includes("bank details"))
    ) {
      inItemSection = false;
      break;
    }

    if (inItemSection) {
      if (/^[-=_*]{3,}$/.test(line.trim())) continue;
      itemSectionLines.push(line);
    }
  }

  // Attempt standard column-based row parsing first
  let pendingDescLines = [];
  const appendContinuation = (text) => {
    const startsNewRow = /^\d+[\.\s\-]+/.test(text.trim());
    const cleanText = text.replace(/^\d+[\.\s\-]+/, "").trim();
    if (!cleanText || cleanText.toLowerCase().includes("hsn/sac")) return;

    if (pendingDescLines.length > 0 || startsNewRow) {
      pendingDescLines.push(cleanText);
      return;
    }

    const lastCharge =
      normalized.additionalCharges[normalized.additionalCharges.length - 1];
    const lastItem = normalized.items[normalized.items.length - 1];
    const lastLine =
      lastCharge && (!lastItem || lastCharge.sourceIndex > lastItem.sourceIndex)
        ? lastCharge
        : lastItem;

    if (lastLine && !/^\d+\s/.test(cleanText)) {
      lastLine.name = `${lastLine.name} ${cleanText}`.replace(/\s+/g, " ").trim();
      return;
    }

    if (cleanText.length > 2) {
      pendingDescLines.push(cleanText);
    }
  };

  const pushParsedLine = (lineData, sourceIndex) => {
    const existingName = pendingDescLines.join(" ").replace(/\s+/g, " ").trim();
    const name = `${existingName} ${lineData.name || ""}`
      .replace(/\s+/g, " ")
      .trim();
    const numeric = value => {
      if (value == null) return null;
      const n = Number(String(value).replaceAll(",", ""));
      return Number.isFinite(n) ? n : null;
    };
    const amount = numeric(lineData.amount);
    const gstRate = numeric(lineData.gstRate);

    if (isAdditionalChargeName(name)) {
      normalized.additionalCharges.push({
        name,
        hsnCode: lineData.hsnCode || "",
        gstRate,
        amount,
        sourceIndex,
      });
    } else {
      const quantity = numeric(lineData.quantity);
      const rate = numeric(lineData.rate);
      const discountPercent = numeric(lineData.discountPercent ?? 0);
      const unit = lineData.unit || "";
      const needsReviewFields = [];
      if (!name) needsReviewFields.push("name");
      if (!(quantity > 0)) needsReviewFields.push("quantity");
      if (rate == null) needsReviewFields.push("rate");
      if (discountPercent == null || discountPercent > 100) needsReviewFields.push("discountPercent");
      if (gstRate == null || gstRate > 100) needsReviewFields.push("gstRate");
      if (!unit) needsReviewFields.push("unit");
      if (amount == null || purchaseLineAmounts(quantity, rate, discountPercent).amount !== amount) {
        needsReviewFields.push("amount");
      }
      normalized.items.push({
        name, hsnCode: lineData.hsnCode || "", quantity, unit, rate, discountPercent,
        gstRate, amount, needsReviewFields, sourceIndex,
      });
    }

    pendingDescLines = [];
  };

  for (let i = 0; i < itemSectionLines.length; i++) {
    // Normalize grid strokes only in the parser. Keep rawText untouched.
    const line = itemSectionLines[i].replace(/[|¦]/g, " ")
      .replace(/^(\d{1,3})\/(?=[A-Za-z])/, "$1 ")
      .replace(/(\d)\)(?=\s+\d+\s*%|\s+[a-z]+\b)/gi, "$1")
      .replace(/([a-z]),(?=\s+[\d,]+\.\d{2}$)/gi, "$1")
      .replace(/\s+/g, " ").trim();
    const lower = line.toLowerCase();
    if (
      lower.startsWith("goods and services") ||
      lower.startsWith("no.") ||
      lower.startsWith("rate") ||
      lower.startsWith("sl ") ||
      lower.startsWith("sr. no") ||
      lower.startsWith("item desc")
    ) {
      continue;
    }

    if (/^\d+(?:,\d+)*(?:\.\d{1,2})?$/.test(line.trim())) {
      if (i === itemSectionLines.length - 1 && /\.\d{2}$/.test(line) && !normalized.subtotal) {
        normalized.subtotal = toMoney(line);
      }
      continue;
    }

    const hsnMatch = line.match(/\b(\d{4,8})\b/);
    const decimalNums = (
      line.match(/\b\d+(?:,\d+)*(?:\.\d{1,2})\b/g) || []
    ).map(toMoney);

    if (decimalNums.length === 0 && !hsnMatch) {
      appendContinuation(line);
      continue;
    }

    // Some embedded PDF tables are extracted right-to-left:
    // "1 Item name 1,953.00 Set 651.00 3 Set 18 % 83011000"
    // "1,953.00 Set 651.00 3 Set 18 % 83011000"
    const reversed = line.match(
      /^(?:\d+\s+)?(?:(.+?)\s+)?([\d,]+(?:\.\d{1,2})?)\s+(?:(\d+(?:\.\d+)?)\s*%\s*)?([a-z]+)\.?\s+([\d,]+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*([a-z]+)\.?\s+(\d+(?:\.\d+)?)\s*%?\s+(\d{4,8})$/i
    );
    if (reversed) {
      const [, name, amount, discountPercent, , rate, quantity, unit, gstRate, hsnCode] = reversed;
      pushParsedLine({ name, amount, discountPercent, rate, quantity, unit, gstRate, hsnCode }, i);
      continue;
    }

    // Amount-first charge row:
    // "60.00 18 % 9965"
    const amountFirstChargeMatch = line.match(
      /^(?:(\d+)\s+)?(.*?)\s*(\d+(?:,\d+)*(?:\.\d{1,2})?)\s+(\d+(?:\.\d+)?)\s*%?\s+(\d{4,8})$/
    );

    if (
      amountFirstChargeMatch &&
      isAdditionalChargeName(
        `${pendingDescLines.join(" ")} ${amountFirstChargeMatch[2]}`
      )
    ) {
      pushParsedLine(
        {
          name: amountFirstChargeMatch[2].trim(),
          amount: amountFirstChargeMatch[3],
          gstRate: amountFirstChargeMatch[4],
          hsnCode: amountFirstChargeMatch[5],
        },
        i
      );
      continue;
    }

    // Standard tabular row:
    // "1 HDMI Cable 2 Meter 8544 10 150.00 18% 1500.00"
    const standardMatch = line.match(
      /^(?:(\d+)\s+)?(.+?)\s+(\d{4,8})\s+(\d+(?:\.\d+)?)\s+(\d+(?:,\d+)*(?:\.\d{1,2})?)\s+(\d+(?:\.\d+)?)%?\s+(\d+(?:,\d+)*(?:\.\d{1,2})?)$/
    );

    if (standardMatch) {
      pushParsedLine(
        {
          name: standardMatch[2].trim(),
          hsnCode: standardMatch[3],
          quantity: standardMatch[4],
          rate: standardMatch[5],
          gstRate: standardMatch[6],
          amount: standardMatch[7],
        },
        i
      );
      continue;
    }

    // Common GST invoice row:
    // "1 Product Name 83011000 18 % 3 Set 651.00 Set 1,953.00"
    // "4 Freight Charges 9965 18 % 60.00"
    const structured = line.match(
      /^(?:\d+\s+)?(?:(.+?)\s+)?(\d{4,8})\s+(\d+(?:\.\d+)?)\s*%?\s+(?:(\d+(?:\.\d+)?)\s*([a-z]+)\.?\s+([\d,]+(?:\.\d+)?)(?:\s+[a-z]+\.?)?\s+(?:(\d+(?:\.\d+)?)\s*%\s*)?)?([\d,]+(?:\.\d{1,2})?)$/i
    );
    if (structured) {
      const [, name, hsnCode, gstRate, quantity, unit, rate, discountPercent, amount] = structured;
      pushParsedLine({ name, hsnCode, gstRate, quantity, unit, rate, discountPercent, amount }, i);
      continue;
    }

    // Ambiguous columns must stay blank. In particular the last decimal may
    // be either an amount or a rate, and is never evidence for both.
    const description = line.replace(/^\d+\s+/, "").split(/\b\d{4,8}\b|\b\d+\.\d+\b/)[0].trim();
    pushParsedLine({ name: description, hsnCode: hsnMatch?.[1] }, i);
  }

  if (pendingDescLines.length) pushParsedLine({}, itemSectionLines.length);
  for (const item of normalized.items) {
    delete item.sourceIndex;
  }
  for (const charge of normalized.additionalCharges) {
    delete charge.sourceIndex;
    charge.type = "charge";
  }

  normalized.hasPrintedTotal = normalized.total > 0;
  normalized.hasPrintedSubtotal = normalized.subtotal > 0;

  // Reconcile totals if missing
  if (
    normalized.subtotal === 0 &&
    (normalized.items.length > 0 || normalized.additionalCharges.length > 0)
  ) {
    normalized.subtotal = Math.round(
      (normalized.items.reduce((sum, it) => sum + (it.amount || 0), 0) +
        normalized.additionalCharges.reduce(
          (sum, charge) => sum + (charge.amount || 0),
          0
        )) *
        100
    ) / 100;
  }

  if (normalized.total === 0) {
    normalized.total = Math.round(
      (normalized.subtotal +
        normalized.cgst +
        normalized.sgst +
        normalized.igst + normalized.roundOff) *
        100
    ) / 100;
  }

  normalized.validation = makeValidationStatus(normalized);

  return normalized;
}

/**
 * Main OCR entry point
 */
async function processInvoice(fileInput, mimeType) {
  const rawText = await extractRawText(fileInput, mimeType);
  const normalized = parseInvoiceText(rawText);

  // Assess confidence & fields that need review
  const needsReviewFields = [];
  if (!normalized.supplier.name) needsReviewFields.push("supplier.name");
  if (!normalized.supplier.gstin) needsReviewFields.push("supplier.gstin");
  if (!normalized.invoiceNumber) needsReviewFields.push("invoiceNumber");
  if (!normalized.invoiceDate) needsReviewFields.push("invoiceDate");
  if (normalized.items.length === 0) needsReviewFields.push("items");
  normalized.additionalCharges.forEach((charge, index) => {
    if (!charge.amount || charge.gstRate == null) needsReviewFields.push(`additionalCharges.${index}`);
  });
  if (Object.values(normalized.validation.matches).includes(false)) needsReviewFields.push("totals");
  normalized.items.forEach((item, index) => {
    for (const field of item.needsReviewFields) needsReviewFields.push(`items.${index}.${field}`);
  });
  if (!normalized.hasPrintedTotal) needsReviewFields.push("total");

  return {
    rawText,
    normalized,
    confidence: {
      isComplete: needsReviewFields.length === 0,
      needsReviewFields,
    },
  };
}

module.exports = {
  extractRawText,
  parseInvoiceText,
  processInvoice,
  normalizeDate,
  isAdditionalChargeName,
};
