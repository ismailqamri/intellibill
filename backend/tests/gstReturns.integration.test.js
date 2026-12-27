const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");
const { testMongoConfig } = require("./helpers/testMongoConfig");
const User = require("../models/User");
const router = require("../routes/gstReportRoutes");
test("GST HTTP report enforces role, tenant, original ownership and IST boundaries", async (t) => {
  const { uri, dbName } = testMongoConfig("gst");
  await mongoose.connect(uri, { dbName });
  process.env.JWT_SECRET = "fixture-secret";
  const app = express();
  app.use("/api/reports", router);
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const owner = await User.create({
    name: "GST",
    email: "gst@example.test",
    password: "test",
    role: "staff",
  });
  const user = owner._id,
    other = new mongoose.Types.ObjectId();
  const request = (query = "from=2025-03-01&to=2025-03-31", auth = true) =>
    fetch(
      "http://127.0.0.1:" +
        server.address().port +
        "/api/reports/gst/returns?" +
        query,
      {
        headers: auth
          ? {
              Authorization:
                "Bearer " + jwt.sign({ id: owner.id }, process.env.JWT_SECRET),
            }
          : {},
      },
    );
  assert.equal((await request("", false)).status, 401);
  assert.equal((await request()).status, 403);
  owner.role = "manager";
  await owner.save();
  assert.equal((await request("from=2025-02-30&to=2025-03-01")).status, 400);
  assert.equal(
    (await request("from=2025-03-01&to=2025-03-02&user=" + other)).status,
    400,
  );
  const insert = async (name, value) =>
    (await mongoose.model(name).collection.insertOne(value)).insertedId;
  const gstNumber = "27AAPFU0939F1ZV",
    customer = await insert("Customer", { user, gstNumber }),
    supplier = await insert("Supplier", { user, gstNumber });
  const foreign = await insert("Customer", { user: other, gstNumber });
  const product = await insert("Product", { user, hsnCode: "9405" });
  const item = {
    product,
    quantity: 2,
    gstRate: 18,
    hsnCode: "9405",
    amount: 236,
  };
  const start = new Date("2025-02-28T18:30Z"),
    end = new Date("2025-03-31T18:30Z"),
    earlier = new Date(+start - 1);
  const sale = {
    user,
    customer,
    invoiceDate: start,
    items: [item],
    taxableAmount: 200,
    cgst: 0,
    sgst: 0,
    igst: 36,
    totalTax: 36,
  };
  const bill = {
    user,
    supplier,
    purchaseDate: start,
    items: [{ ...item, amount: 200 }],
    taxableAmount: 200,
    cgst: 18,
    sgst: 18,
    igst: 0,
    totalTax: 36,
  };
  const invoice = await insert("Invoice", {
    ...sale,
    invoiceNumber: "OLD",
    invoiceDate: earlier,
  });
  await insert("Invoice", { ...sale, invoiceNumber: "IN" });
  await insert("Invoice", { ...sale, invoiceNumber: "END", invoiceDate: end });
  await insert("Invoice", {
    ...sale,
    invoiceNumber: "VOID",
    status: "CANCELLED",
  });
  const outside = await insert("Invoice", {
    ...sale,
    user: other,
    invoiceNumber: "SECRET",
  });
  await insert("Invoice", {
    ...sale,
    user: undefined,
    invoiceNumber: "LEGACY",
  });
  const purchase = await insert("Purchase", { ...bill, billNumber: "P1" });
  const hidden = await insert("Purchase", {
    ...bill,
    billNumber: "P2",
    user: other,
  });
  const note = {
    createdAt: new Date(+end - 1),
    totalAmount: 118,
    items: [{ product, quantity: 1 }],
  };
  await insert("SalesReturn", { ...note, invoice, returnNumber: "C1" });
  await insert("SalesReturn", {
    ...note,
    invoice: outside,
    returnNumber: "C2",
  });
  await insert("SalesReturn", {
    ...note,
    invoice,
    returnNumber: "C3",
    createdAt: end,
  });
  await insert("PurchaseReturn", { ...note, purchase, returnNumber: "P1" });
  await insert("PurchaseReturn", {
    ...note,
    purchase: hidden,
    returnNumber: "P2",
  });
  const response = await request();
  assert.equal(response.status, 200);
  const { report } = await response.json();
  assert.deepEqual(report.counts, {
    invoices: 1,
    bills: 1,
    salesReturns: 1,
    purchaseReturns: 1,
  });
  assert.equal(report.outward.igst, 18);
  assert.equal(report.hsn[0].taxable, 100);
  assert.equal(report.provisional.cgst, 9);
  assert.equal(report.provisional.sgst, 9);
  assert.equal(report.payable, 0);
  assert.equal(report.issueCount, 0);
  await insert("Invoice", {
    ...sale,
    customer: foreign,
    invoiceNumber: "BROKEN",
  });
  const checked = (await (await request()).json()).report;
  assert.equal(checked.buyers.find((b) => b.label === "Review").count, 1);
  assert.equal(checked.buyers.find((b) => b.label === "B2B").count, 1);
  assert.equal(
    (await (await request("from=2024-01-01&to=2024-01-31")).json()).report
      .outward.total,
    0,
  );
});
