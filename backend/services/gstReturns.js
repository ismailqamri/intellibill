const fields = ["taxable", "cgst", "sgst", "igst"];
const empty = () => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0 });
const tax = (t) => t.cgst + t.sgst + t.igst;
const money = (n) => Math.round((n + Number.EPSILON) * 100);
const valid = (n) =>
  Number.isFinite(n) && n >= 0 && Number.isSafeInteger(money(n));
function add(dest, src, sign = 1) {
  for (const key of fields) dest[key] += sign * src[key];
}
function output(t) {
  return {
    ...Object.fromEntries(fields.map((k) => [k, t[k] / 100])),
    total: tax(t) / 100,
  };
}
function registration(value) {
  const id = String(value ?? "")
    .trim()
    .toUpperCase();
  if (!id) return "B2C";
  if (
    !/^(0[1-9]|1\d|2[0-7]|29|3[0-8]|97)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
      id,
    )
  )
    return "Review";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = parseInt(id[i], 36) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return (sum + parseInt(id[14], 36)) % 36 === 0 ? "B2B" : "Review";
}

// Allocate each recorded component separately. Cumulative rounding leaves
// no residual paise even across repeated partial credits.
function allocate(total, weights) {
  const denominator = weights.reduce((a, b) => a + b, 0);
  let running = 0,
    assigned = 0;
  return weights.map((w) => {
    running += w;
    const next = denominator ? Math.round(total * (running / denominator)) : 0;
    const value = next - assigned;
    assigned = next;
    return value;
  });
}
function split(doc, purchase, totals, warn) {
  if (
    purchase &&
    doc.additionalCharges != null &&
    !Array.isArray(doc.additionalCharges)
  )
    return null;
  const items = Array.isArray(doc.items) ? doc.items : [];
  if (
    !items.length ||
    items.some(
      (i) =>
        !i ||
        !valid(i.amount) ||
        !valid(i.gstRate) ||
        i.gstRate > 100 ||
        !Number.isFinite(i.quantity) ||
        i.quantity <= 0,
    )
  )
    return null;
  const charges = purchase
    ? (doc.additionalCharges || []).filter((c) => c?.taxTreatment === "taxable")
    : [];
  const all = [...items, ...charges];
  if (all.some((i) => !valid(i.amount) || !valid(i.gstRate))) return null;
  const values = all.map((i) => money(i.amount));
  const sum = values.reduce((a, b) => a + b, 0);
  // Created invoices store gross lines. Edited invoices and purchases store net lines.
  const gross =
    !purchase &&
    Math.abs(sum - totals.taxable - tax(totals)) <
      Math.abs(sum - totals.taxable);
  const bases = values.map((v, i) =>
    gross ? Math.round((v * 100) / (100 + all[i].gstRate)) : v,
  );
  const weights = bases.map((v, i) => (v * all[i].gstRate) / 100);
  const mismatch =
    Math.abs(bases.reduce((a, b) => a + b, 0) - totals.taxable) > all.length ||
    Math.abs(weights.reduce((a, b) => a + b, 0) - tax(totals)) > all.length + 1;
  if (mismatch) {
    warn(
      "Line rates or amounts disagree with the header. Check HSN and return allocations.",
    );
  }
  if (
    (totals.taxable && !bases.some(Boolean)) ||
    (tax(totals) && !weights.some(Boolean))
  )
    return null;
  const parts = all.map(() => empty());
  for (const k of fields) {
    allocate(totals[k], k === "taxable" ? bases : weights).forEach(
      (n, i) => (parts[i][k] = n),
    );
  }
  return {
    mismatch,
    lines: items.map((i, index) => ({
      item: i,
      amount: parts[index],
      used: 0,
    })),
  };
}
function group(map, key) {
  if (!map.has(key)) map.set(key, { amount: empty(), count: 0 });
  return map.get(key);
}
function table(map) {
  return [...map]
    .map(([label, g]) => ({ label, count: g.count, ...output(g.amount) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function createReport() {
  const sales = empty(),
    purchases = empty(),
    credits = empty(),
    debits = empty(),
    itc = empty();
  const buyers = new Map(),
    locations = new Map(),
    hsn = new Map();
  const counts = { invoices: 0, bills: 0, salesReturns: 0, purchaseReturns: 0 };
  const issues = [];
  let issueCount = 0;
  function consume(doc, purchase = false, notes = null, start = null) {
    if (!doc || doc.status === "CANCELLED" || doc.cancelledAt) return;
    const number =
      (purchase ? doc.billNumber : doc.invoiceNumber) ||
      String(doc._id || "Unknown");
    const warnings = new Set();
    const warn = (message) => {
      if (warnings.has(message)) return;
      warnings.add(message);
      issueCount++;
      if (issues.length < 100)
        issues.push({
          document: number,
          kind: purchase ? "Purchase" : "Sale",
          message,
        });
    };
    const values = [doc.taxableAmount, doc.cgst, doc.sgst, doc.igst];
    if (!values.every(valid)) {
      warn("Missing or invalid taxable value or tax split. Document excluded.");
      return;
    }
    const totals = Object.fromEntries(
      fields.map((k, i) => [k, money(values[i])]),
    );
    const mixed = totals.igst > 0 && (totals.cgst > 0 || totals.sgst > 0);
    const mode = mixed
      ? "Review"
      : totals.igst
        ? "Interstate"
        : tax(totals)
          ? "Intrastate"
          : "Undetermined";
    const inconsistent =
      mixed ||
      !valid(doc.totalTax) ||
      money(doc.totalTax) !== tax(totals) ||
      Math.abs(totals.cgst - totals.sgst) > 1 ||
      (tax(totals) > 0 &&
        doc.taxMode &&
        doc.taxMode !== (totals.igst ? "inter" : "intra"));
    if (inconsistent)
      warn(
        "Inconsistent tax breakdown. Recorded components retained for review.",
      );
    const party = purchase ? doc.supplier : doc.customer;
    const category =
      party && !doc.party ? "Review" : registration(doc.party?.gstNumber);
    if (category === "Review")
      warn(
        "Invalid GSTIN or unavailable account contact. Registration needs review.",
      );
    const allocation = split(doc, purchase, totals, warn);
    const lines = allocation?.lines;
    const eligible =
      purchase &&
      category === "B2B" &&
      !inconsistent &&
      allocation &&
      !allocation.mismatch;
    if (purchase && !eligible && tax(totals))
      warn(
        "Excluded from provisional ITC. Verify supplier registration and tax details.",
      );
    function record(amount, adjustment) {
      const sign = adjustment ? -1 : 1;
      if (purchase) {
        add(adjustment ? debits : purchases, amount, sign);
        if (eligible) add(itc, amount, sign);
        counts[adjustment ? "purchaseReturns" : "bills"]++;
      } else {
        add(adjustment ? credits : sales, amount, sign);
        counts[adjustment ? "salesReturns" : "invoices"]++;
        for (const g of [group(buyers, category), group(locations, mode)]) {
          add(g.amount, amount, sign);
          if (!adjustment) g.count++;
        }
      }
    }
    function classify(line, amount, sign) {
      if (purchase) return;
      let code = String(line?.hsnCode ?? "").trim();
      if (!/^\d{4}(\d{2}){0,2}$/.test(code) || /^0+$/.test(code)) {
        const catalog = doc.catalog?.find(
          (p) => String(p._id) === String(line?.product),
        );
        warn(
          "Missing or invalid document HSN" +
            (catalog?.hsnCode ? ". Check product HSN " + catalog.hsnCode : "") +
            ".",
        );
        code = "Unverified";
      }
      add(group(hsn, code).amount, amount, sign);
    }
    if (!notes) {
      record(totals, false);
      if (lines) lines.forEach((l) => classify(l.item, l.amount, 1));
      else {
        warn(
          "Missing or invalid lines. Header retained without item allocation.",
        );
        classify(null, totals, 1);
      }
      return;
    }
    if (!lines) {
      warn("Unable to allocate returns. Adjustments excluded.");
      return;
    }
    for (const note of notes) {
      if (note.status === "CANCELLED" || note.cancelledAt) continue;
      const current = note.createdAt >= start;
      const ref = note.returnNumber || "Return";
      if (
        !Array.isArray(note.items) ||
        !note.items.length ||
        note.createdAt < (purchase ? doc.purchaseDate : doc.invoiceDate)
      ) {
        warn(ref + " has missing lines or predates the original. Excluded.");
        continue;
      }
      const amount = empty();
      let accepted = false;
      for (const item of note.items) {
        const matches = lines.filter(({ item: l }) =>
          purchase && item?.purchaseItemId
            ? String(l._id) === String(item.purchaseItemId) &&
              (!item.product || String(l.product) === String(item.product))
            : item?.product && String(l.product) === String(item.product),
        );
        const l = matches[0],
          q = item?.quantity;
        if (
          matches.length !== 1 ||
          !Number.isFinite(q) ||
          q <= 0 ||
          l.used + q > l.item.quantity + 1e-9
        ) {
          warn(
            ref +
              " has an unmatched, ambiguous or excess return line. Line excluded.",
          );
          continue;
        }
        const part = empty();
        for (const k of fields) {
          const share = (n) => Math.round(l.amount[k] * (n / l.item.quantity));
          part[k] = share(l.used + q) - share(l.used);
        }
        l.used += q;
        if (current) {
          accepted = true;
          add(amount, part);
          classify(l.item, part, -1);
        }
      }
      if (accepted) {
        if (
          !valid(note.totalAmount) ||
          Math.abs(money(note.totalAmount) - amount.taxable - tax(amount)) > 1
        )
          warn(
            ref +
              " differs from the proportional original amount. Original split used.",
          );
        record(amount, true);
      }
    }
  }
  function finish() {
    const outward = { ...sales },
      inward = { ...purchases };
    add(outward, credits);
    add(inward, debits);
    const balance = tax(outward) - tax(itc);
    return {
      counts,
      issueCount,
      issues,
      sales: output(sales),
      salesReturns: output(credits),
      outward: output(outward),
      purchases: output(purchases),
      purchaseReturns: output(debits),
      inward: output(inward),
      provisional: output(itc),
      balance: balance / 100,
      payable: Math.max(0, balance) / 100,
      buyers: table(buyers),
      locations: table(locations),
      hsn: table(hsn),
    };
  }
  return { consume, finish };
}
module.exports = { createReport, registration };
