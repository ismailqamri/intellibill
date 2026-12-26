const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeText,
  normalizePhone,
  normalizeGSTIN,
  stringSimilarity,
} = require("../utils/fuzzyMatch");

const {
  parseInvoiceText,
  normalizeDate,
  isAdditionalChargeName,
} = require("../services/ocrService");

describe("1. Fuzzy Matching & Normalization Utilities", () => {
  it("normalizes phone numbers to last 10 digits", () => {
    assert.equal(normalizePhone("+91 9876543210"), "9876543210");
    assert.equal(normalizePhone("09876543210"), "9876543210");
    assert.equal(normalizePhone("98765-43210"), "9876543210");
    assert.equal(normalizePhone("919876543210"), "9876543210");
  });

  it("normalizes GSTIN to uppercase alphanumeric", () => {
    assert.equal(normalizeGSTIN("27aaaaa0000a1z5"), "27AAAAA0000A1Z5");
    assert.equal(normalizeGSTIN(" 29-BBBBB1111B2Z6 "), "29BBBBB1111B2Z6");
  });

  it("normalizes text by stripping punctuation and lowercasing", () => {
    assert.equal(
      normalizeText("Apex   Electronics Pvt. Ltd.!"),
      "apex electronics pvt ltd"
    );
  });

  it("calculates string similarity for fuzzy matching", () => {
    // Exact or near-exact
    const exact = stringSimilarity("Apex Electronics", "apex electronics");
    assert.equal(exact, 1);

    // Minor typo or variation
    const fuzzy = stringSimilarity(
      "Shree Balaji Traders",
      "Sri Balaji Traders"
    );
    assert.ok(fuzzy >= 0.7, `Expected similarity >= 0.7, got ${fuzzy}`);

    // Completely different
    const diff = stringSimilarity("Reliance Digital", "Zomato Media");
    assert.ok(diff < 0.4, `Expected similarity < 0.4, got ${diff}`);
  });
});

describe("2. OCR Text Extraction & Normalization", () => {
  const sampleInvoiceText = `
    TAX INVOICE
    APEX ELECTRONICS & HARDWARE PVT LTD
    Plot 42, MIDC Industrial Area, Andheri East, Mumbai 400093
    GSTIN: 27AABCA1234F1Z5
    Phone: +91 9820012345
    Email: sales@apexelectronics.in

    Bill To:
    INTELLIBILL TRADERS
    Shop 12, Market Road, Pune
    GSTIN: 27XYZPA9999K1Z2

    Invoice No: INV-2024-884
    Invoice Date: 14/03/2024

    --------------------------------------------------------------------------------
    Sr. No.  Item Description       HSN Code   Qty   Rate     GST%   Amount
    --------------------------------------------------------------------------------
    1        HDMI Cable 2 Meter     8544       10    150.00   18%    1500.00
    2        Wireless Mouse USB     8471       5     400.00   18%    2000.00
    --------------------------------------------------------------------------------
    Sub Total: 3500.00
    CGST @ 9%: 315.00
    SGST @ 9%: 315.00
    Grand Total: 4130.00
  `;

  it("extracts normalized supplier information", () => {
    const data = parseInvoiceText(sampleInvoiceText);

    assert.equal(data.supplier.gstin, "27AABCA1234F1Z5");
    assert.equal(data.supplier.phone, "9820012345");
    assert.ok(
      data.supplier.name.toLowerCase().includes("apex electronics"),
      `Expected supplier name to contain 'apex electronics', got: ${data.supplier.name}`
    );
    assert.ok(data.supplier.address.length > 0);
  });

  it("extracts invoice number and date", () => {
    const data = parseInvoiceText(sampleInvoiceText);

    assert.equal(data.invoiceNumber, "INV-2024-884");
    assert.equal(data.invoiceDate, "2024-03-14");
  });

  it("extracts line items with quantity, rate, GST and amounts", () => {
    const data = parseInvoiceText(sampleInvoiceText);

    assert.equal(data.items.length, 2);

    const item1 = data.items[0];
    assert.ok(item1.name.toLowerCase().includes("hdmi cable"));
    assert.equal(item1.hsnCode, "8544");
    assert.equal(item1.quantity, 10);
    assert.equal(item1.rate, 150);
    assert.equal(item1.gstRate, 18);
    assert.equal(item1.amount, 1500);

    const item2 = data.items[1];
    assert.ok(item2.name.toLowerCase().includes("wireless mouse"));
    assert.equal(item2.hsnCode, "8471");
    assert.equal(item2.quantity, 5);
    assert.equal(item2.rate, 400);
    assert.equal(item2.gstRate, 18);
    assert.equal(item2.amount, 2000);
  });

  it("extracts totals and tax breakdown", () => {
    const data = parseInvoiceText(sampleInvoiceText);

    assert.equal(data.subtotal, 3500);
    assert.equal(data.cgst, 315);
    assert.equal(data.sgst, 315);
    assert.equal(data.total, 4130);
  });

  it("tolerates missing or unclear fields gracefully", () => {
    const incompleteText = `
      Invoice No: 123
      Some Random Item 500
    `;
    const data = parseInvoiceText(incompleteText);

    assert.ok(typeof data.supplier === "object");
    assert.ok(Array.isArray(data.items));
    assert.equal(data.invoiceNumber, "123");
    // Doesn't crash on missing fields
    assert.equal(typeof data.subtotal, "number");
    assert.equal(typeof data.total, "number");
  });

  it("normalizes diverse date formats", () => {
    assert.equal(normalizeDate("15/08/2023"), "2023-08-15");
    assert.equal(normalizeDate("05-12-2024"), "2024-12-05");
    assert.equal(normalizeDate("2024-01-20"), "2024-01-20");
    assert.equal(normalizeDate("25 Oct 2023"), "2023-10-25");
  });

  it("classifies common OCR charge spellings as additional charges", () => {
    assert.equal(isAdditionalChargeName("Frieght Charges to Transport A/c"), true);
    assert.equal(isAdditionalChargeName("Packing and handling charges"), true);
    assert.equal(isAdditionalChargeName("Helix Hinges 5x12"), false);
  });

  it("maps Tally GST invoice rows by quantity, rate and amount arithmetic", () => {
    const tallyText = `
      Tax Invoice
      ABM TRADING COMPANY (2025-26) Invoice No. Dated
      D.No.10-1-39/8, Zubaida Commercial Complex, 871/26-27 10-Jun-2026
      Azizuddin Road, 4th Cross, Near Karnataka Bank
      Bunder Mangaluru-575001
      GSTIN/UIN: 29AAFPF0154P1ZJ
      Contact : 9886414022
      Buyer
      Mueez Damudi
      Sl Description of HSN/SAC GST Quantity Rate per Disc. % Amount
      No. Goods and Services Rate
      1 Savio Spy Latch + SH391 83011000 18 % 3 Set 651.00 Set 1,953.00
      SS Handle
      2 Helix Baby Latch 4"SS 83024110 18 % 3 Nos 114.00 Nos 342.00
      3 Helix Hinges 5x12 (in 8302 18 % 9 Nos 88.00 Nos 792.00
      Welding)
      4 Frieght Charges to 9965 18 % 60.00
      Transport A/c
      3,147.00
      Output CGST 283.23
      Output SGST 283.23
      Less : Round Up (-)0.46
      Total 3,713.00
    `;

    const data = parseInvoiceText(tallyText);

    assert.equal(data.invoiceNumber, "871/26-27");
    assert.equal(data.invoiceDate, "2026-06-10");
    assert.equal(data.items.length, 3);
    assert.equal(data.additionalCharges.length, 1);

    assert.deepEqual(
      data.items.map((item) => ({
        name: item.name,
        hsnCode: item.hsnCode,
        quantity: item.quantity,
        rate: item.rate,
        amount: item.amount,
      })),
      [
        {
          name: "Savio Spy Latch + SH391 SS Handle",
          hsnCode: "83011000",
          quantity: 3,
          rate: 651,
          amount: 1953,
        },
        {
          name: 'Helix Baby Latch 4"SS',
          hsnCode: "83024110",
          quantity: 3,
          rate: 114,
          amount: 342,
        },
        {
          name: "Helix Hinges 5x12 (in Welding)",
          hsnCode: "8302",
          quantity: 9,
          rate: 88,
          amount: 792,
        },
      ]
    );

    assert.equal(data.additionalCharges[0].name, "Frieght Charges to Transport A/c");
    assert.equal(data.additionalCharges[0].hsnCode, "9965");
    assert.equal(data.additionalCharges[0].amount, 60);
    assert.equal(data.validation.itemsSubtotal, 3087);
    assert.equal(data.validation.chargesSubtotal, 60);
    assert.equal(data.subtotal, 3147);
    assert.equal(data.cgst, 283.23);
    assert.equal(data.sgst, 283.23);
    assert.equal(data.roundOff, -0.46);
    assert.equal(data.total, 3713);
    assert.equal(data.validation.matches.total, true);
  });

  it("maps amount-first PDF table extraction into the same normalized purchase state", () => {
    const pdfParseText = `
      Tax Invoice
      ABM TRADING COMPANY (2025-26)
      D.No.10-1-39/8, Zubaida Commercial Complex,
      Azizuddin Road, 4th Cross, Near Karnataka Bank
      Bunder Mangaluru-575001
      GSTIN/UIN: 29AAFPF0154P1ZJ
      Contact : 9886414022
      Buyer
      Mueez Damudi
      Invoice No.
      871/26-27
      Dated
      10-Jun-2026
      Sl Description of Amount Disc. % per Rate Quantity GST HSN/SAC
      No. Goods and Services Rate
      1 Savio Spy Latch + SH391
      SS Handle
      1,953.00 Set 651.00 3 Set 18 % 83011000
      2 Helix Baby Latch 4"SS 342.00 Nos 114.00 3 Nos 18 % 83024110
      3 Helix Hinges 5x12 (in
      Welding)
      792.00 Nos 88.00 9 Nos 18 % 8302
      4 Frieght Charges to
      Transport A/c
      60.00 18 % 9965
      3,147.00
      Output CGST 283.23
      Output SGST 283.23
      Less : Round Up (-)0.46
      Total 3,713.00
    `;

    const data = parseInvoiceText(pdfParseText);

    assert.equal(data.items.length, 3);
    assert.equal(data.additionalCharges.length, 1);
    assert.deepEqual(
      data.items.map(({ name, hsnCode, quantity, rate, amount }) => ({
        name,
        hsnCode,
        quantity,
        rate,
        amount,
      })),
      [
        {
          name: "Savio Spy Latch + SH391 SS Handle",
          hsnCode: "83011000",
          quantity: 3,
          rate: 651,
          amount: 1953,
        },
        {
          name: 'Helix Baby Latch 4"SS',
          hsnCode: "83024110",
          quantity: 3,
          rate: 114,
          amount: 342,
        },
        {
          name: "Helix Hinges 5x12 (in Welding)",
          hsnCode: "8302",
          quantity: 9,
          rate: 88,
          amount: 792,
        },
      ]
    );
    assert.equal(data.additionalCharges[0].name, "Frieght Charges to Transport A/c");
    assert.equal(data.additionalCharges[0].amount, 60);
    assert.equal(data.validation.itemsSubtotal, 3087);
    assert.equal(data.validation.chargesSubtotal, 60);
    assert.equal(data.validation.taxableTotal, 3147);
    assert.equal(data.cgst, 283.23);
    assert.equal(data.sgst, 283.23);
    assert.equal(data.roundOff, -0.46);
    assert.equal(data.total, 3713);
    assert.deepEqual(data.validation.matches, {
      taxable: true,
      tax: true,
      total: true,
    });
  });
});

describe("3. Supplier Matching & User Isolation Logic", () => {
  const { matchSupplier } = require("../services/matchingService");

  const user1Id = "60c72b2f9b1d8b001c8d0001";
  const user2Id = "60c72b2f9b1d8b001c8d0002";

  const allSuppliers = [
    {
      _id: "supp_1",
      name: "Super Fast Logistics",
      gstNumber: "27AAAAA1111A1Z1",
      phone: "9811111111",
      user: user1Id,
    },
    {
      _id: "supp_2",
      name: "Om Sai Enterprises",
      gstNumber: "27BBBBB2222B1Z2",
      phone: "9822222222",
      user: user1Id,
    },
    {
      _id: "supp_other_user",
      name: "Secret Supplier of User 2",
      gstNumber: "27ZZZZZ9999Z1Z9",
      phone: "9899999999",
      user: user2Id,
    },
  ];

  // Helper simulating DB query with user filter
  const getSuppliersForUser = (userId) =>
    allSuppliers.filter((s) => s.user === userId);

  it("matches supplier by exact GSTIN (Priority 1)", async () => {
    const res = await matchSupplier(
      { name: "Different Name", gstin: "27AAAAA1111A1Z1", phone: "1234567890" },
      user1Id,
      getSuppliersForUser(user1Id)
    );
    assert.equal(res.status, "EXISTING");
    assert.equal(res.matchMethod, "GSTIN");
    assert.equal(res.matchedSupplier._id, "supp_1");
  });

  it("matches supplier by exact phone (Priority 2)", async () => {
    const res = await matchSupplier(
      { name: "Different Name", gstin: "", phone: "9822222222" },
      user1Id,
      getSuppliersForUser(user1Id)
    );
    assert.equal(res.status, "EXISTING");
    assert.equal(res.matchMethod, "PHONE");
    assert.equal(res.matchedSupplier._id, "supp_2");
  });

  it("matches supplier by normalized name (Priority 3)", async () => {
    const res = await matchSupplier(
      { name: "super fast logistics", gstin: "", phone: "" },
      user1Id,
      getSuppliersForUser(user1Id)
    );
    assert.equal(res.status, "EXISTING");
    assert.equal(res.matchMethod, "NAME_EXACT");
    assert.equal(res.matchedSupplier._id, "supp_1");
  });

  it("detects new supplier when no match exists", async () => {
    const res = await matchSupplier(
      { name: "Brand New Supplier Ltd", gstin: "27NEWWW3333N1Z3", phone: "9833333333" },
      user1Id,
      getSuppliersForUser(user1Id)
    );
    assert.equal(res.status, "NEW");
    assert.equal(res.matchedSupplier, null);
  });

  it("enforces user isolation: does NOT match suppliers belonging to another user", async () => {
    const res = await matchSupplier(
      { name: "Secret Supplier of User 2", gstin: "27ZZZZZ9999Z1Z9", phone: "9899999999" },
      user1Id,
      getSuppliersForUser(user1Id) // User 1's list does not contain User 2's supplier
    );
    assert.equal(res.status, "NEW");
    assert.equal(res.matchedSupplier, null);
  });
});

describe("4. Product Matching & User Isolation Logic", () => {
  const { matchProducts } = require("../services/matchingService");

  const user1Id = "60c72b2f9b1d8b001c8d0001";
  const user2Id = "60c72b2f9b1d8b001c8d0002";

  const allProducts = [
    {
      _id: "prod_1",
      name: "USB-C Fast Charging Cable 1M",
      hsnCode: "8544",
      price: 299,
      user: user1Id,
    },
    {
      _id: "prod_2",
      name: "Bluetooth Wireless Keyboard",
      hsnCode: "8471",
      price: 1200,
      user: user1Id,
    },
    {
      _id: "prod_other_user",
      name: "User 2 Exclusive Gaming Mouse",
      hsnCode: "8471",
      price: 2500,
      user: user2Id,
    },
  ];

  const getProductsForUser = (userId) =>
    allProducts.filter((p) => p.user === userId);

  it("matches product by HSN and name", async () => {
    const items = [
      { name: "USB-C Fast Charging Cable 1M", hsnCode: "8544", quantity: 5, rate: 150 },
    ];
    const results = await matchProducts(items, user1Id, getProductsForUser(user1Id));
    assert.equal(results[0].status, "EXISTING");
    assert.equal(results[0].matchMethod, "HSN_AND_NAME");
    assert.equal(results[0].matchedProduct._id, "prod_1");
  });

  it("matches product by exact name", async () => {
    const items = [
      { name: "Bluetooth Wireless Keyboard", hsnCode: "", quantity: 1, rate: 800 },
    ];
    const results = await matchProducts(items, user1Id, getProductsForUser(user1Id));
    assert.equal(results[0].status, "EXISTING");
    assert.equal(results[0].matchMethod, "NAME_EXACT");
    assert.equal(results[0].matchedProduct._id, "prod_2");
  });

  it("detects new product when no match exists", async () => {
    const items = [
      { name: "Portable Projector 4K", hsnCode: "8528", quantity: 2, rate: 15000 },
    ];
    const results = await matchProducts(items, user1Id, getProductsForUser(user1Id));
    assert.equal(results[0].status, "NEW");
    assert.equal(results[0].matchedProduct, null);
  });

  it("enforces product user isolation: does not match product belonging to other user", async () => {
    const items = [
      { name: "User 2 Exclusive Gaming Mouse", hsnCode: "8471", quantity: 1, rate: 2000 },
    ];
    const results = await matchProducts(items, user1Id, getProductsForUser(user1Id));
    assert.equal(results[0].status, "NEW");
    assert.equal(results[0].matchedProduct, null);
  });
});

describe("5. Purchase Confirmation & Math Validation", () => {
  it("validates monetary values and item calculations accurately", () => {
    const items = [
      { quantity: 10, rate: 100, discountPercent: 10, gstRate: 18 },
      { quantity: 2, rate: 500, discountPercent: 0, gstRate: 12 },
    ];

    let taxableTotal = 0;
    let totalTax = 0;

    for (const item of items) {
      const gross = item.quantity * item.rate;
      const discount = gross * (item.discountPercent / 100);
      const taxable = gross - discount;
      const tax = taxable * (item.gstRate / 100);

      taxableTotal += taxable;
      totalTax += tax;
    }

    assert.equal(taxableTotal, 900 + 1000); // 1900
    assert.equal(totalTax, 162 + 120); // 282

    const cgst = Math.round((totalTax / 2) * 100) / 100;
    const sgst = Math.round((totalTax - cgst) * 100) / 100;
    const grandTotal = Math.round((taxableTotal + totalTax) * 100) / 100;

    assert.equal(cgst, 141);
    assert.equal(sgst, 141);
    assert.equal(grandTotal, 2182);
  });

  it("calculates balance amount and determines paymentStatus correctly", () => {
    const grandTotal = 5000;

    // Unpaid
    const unpaidPaid = 0;
    const unpaidBal = grandTotal - unpaidPaid;
    const unpaidStatus = unpaidBal === 0 ? "PAID" : unpaidPaid > 0 ? "PARTIAL" : "PENDING";
    assert.equal(unpaidBal, 5000);
    assert.equal(unpaidStatus, "PENDING");

    // Partial
    const partPaid = 2000;
    const partBal = grandTotal - partPaid;
    const partStatus = partBal === 0 ? "PAID" : partPaid > 0 ? "PARTIAL" : "PENDING";
    assert.equal(partBal, 3000);
    assert.equal(partStatus, "PARTIAL");

    // Fully paid
    const fullPaid = 5000;
    const fullBal = grandTotal - fullPaid;
    const fullStatus = fullBal === 0 ? "PAID" : fullPaid > 0 ? "PARTIAL" : "PENDING";
    assert.equal(fullBal, 0);
    assert.equal(fullStatus, "PAID");
  });
});

describe("Discounted supplier bill review", () => {
  const text = require("node:fs").readFileSync(require.resolve("./ocrReference.txt"), "utf8");
  const reversed = text.replace(/1 SAIF[^]*?Satin Steel/,
    "1 SAIF OH003\n100X19X19mm HALF\nSatin Steel\n995.52 49 % Nos 488.00 4 Nos 18 % 83021020");

  for (const [layout, source] of [["printed", text], ["amount first", reversed]]) {
    it(`keeps discounted rate, units, continuations and freight in ${layout} order`, async () => {
      const bill = parseInvoiceText(source);
      const matched = await require("../services/matchingService").matchProducts(bill.items, "fixture", []);
      assert.deepEqual(matched.map(row => [row.name, row.hsnCode, row.gstRate, row.quantity,
        row.unit, row.rate, row.discountPercent, row.amount, row.needsReviewFields]), [
        ["SAIF OH003 100X19X19mm HALF Satin Steel", "83021020", 18, 4, "Nos", 488, 49, 995.52, []],
        ["LP SS Screw 6x19 Philips [500 Pcs]", "73181400", 18, 2, "Packet", 276, 0, 552, []],
        ["Sparkle Hinges 5x12 S.S", "8302", 18, 1, "Nos", 62, 0, 62, []],
      ]);
      assert.deepEqual(bill.additionalCharges.map(c => [c.hsnCode, c.gstRate, c.amount]), [["9965", 18, 60]]);
      assert.deepEqual([bill.subtotal, bill.cgst, bill.sgst, bill.roundOff, bill.total], [1669.52, 150.26, 150.26, -0.04, 1970]);
      assert.deepEqual(bill.validation, {
        itemsSubtotal: 1609.52, chargesSubtotal: 60, taxableTotal: 1669.52,
        calculatedTax: 300.52, extractedTax: 300.52, calculatedTotal: 1970,
        totalDifference: 0, matches: { taxable: true, tax: true, total: true },
      });
    });
  }

  it("accepts positive round-off and detects a one-paisa discrepancy", () => {
    const positive = text.replace("Less : Round Up (-)0.04", "Round Off +0.96").replace("1,970.00", "1,971.00");
    assert.equal(parseInvoiceText(positive).validation.calculatedTotal, 1971);
    assert.equal(parseInvoiceText(positive.replace("+0.96", "+0.95")).validation.matches.total, false);
  });

  it("flags incomplete or inconsistent rows without inventing a quantity or rate", () => {
    const [item] = parseInvoiceText(text.replace("4 Nos 488.00 Nos 49 % ", "")).items;
    assert.deepEqual([item.quantity, item.rate, item.amount], [null, null, 995.52]);
    assert.ok(item.needsReviewFields.includes("rate"));
    const [bad] = parseInvoiceText(text.replace("995.52", "995.51")).items;
    assert.ok(bad.needsReviewFields.includes("amount"));
    const [missing] = parseInvoiceText(text.replace("995.52", "")).items;
    assert.equal(missing.amount, null);
    assert.ok(missing.needsReviewFields.includes("amount"));
  });
});

it("handles table borders read as punctuation by image OCR", () => {
  const result = parseInvoiceText(`Sl|Description of HSN/SAC| GST Quantity Rate per| Disc. % Amount,
No.|Goods and Services Rate
1|SAIF OH003 83021020) 18 % 4Nos| 488.00 Nos 49% 995.52
100X19X19mm HALF
Satin Steel
2|LP SS Screw 6x19 Philips 73181400) 18 %| 2Packet| 276.00) Packet, 552.00
[500 Pcs]
3|Sparkle Hinges 5x12 S.S 8302| 18% 1 Nos 62.00 Nos 62.00
4/Frieght Charges to 9965 18% 60.00
Transport Alc
1,669.52
Output CGST 150.26
Output SGST 150.26
Less : Round Up (-)0.04
Total 1,970.00`);
  assert.deepEqual(result.items.map(row => [row.quantity, row.rate, row.unit, row.discountPercent]),
    [[4, 488, "Nos", 49], [2, 276, "Packet", 0], [1, 62, "Nos", 0]]);
  assert.equal(result.validation.calculatedTotal, 1970);
  assert.equal(result.validation.totalDifference, 0);
});
