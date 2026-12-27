const Invoice = require("../models/Invoice");
const Purchase = require("../models/Purchase");
const SalesReturn = require("../models/SalesReturn");
const PurchaseReturn = require("../models/PurchaseReturn");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Product = require("../models/Product");
const { createReport } = require("./gstReturns");

const active = { status: { $ne: "CANCELLED" }, cancelledAt: null };
const documentFields = {
  status: 1,
  cancelledAt: 1,
  customer: 1,
  supplier: 1,
  invoiceNumber: 1,
  billNumber: 1,
  invoiceDate: 1,
  purchaseDate: 1,
  taxableAmount: 1,
  cgst: 1,
  sgst: 1,
  igst: 1,
  totalTax: 1,
  taxMode: 1,
  items: 1,
  additionalCharges: 1,
};
function lookup(model, localField, user, as, fields) {
  return {
    $lookup: {
      from: model.collection.name,
      localField,
      foreignField: "_id",
      pipeline: [{ $match: { user } }, { $project: fields }],
      as,
    },
  };
}

async function readSide(report, user, start, end, purchase) {
  const parent = purchase ? Purchase : Invoice;
  const note = purchase ? PurchaseReturn : SalesReturn;
  const fk = purchase ? "purchase" : "invoice";
  const date = purchase ? "purchaseDate" : "invoiceDate";
  const owned = { user, ...active };
  const range = { $gte: start, $lt: end };
  const enrich = [
    lookup(
      purchase ? Supplier : Customer,
      purchase ? "supplier" : "customer",
      user,
      "party",
      { gstNumber: 1 },
    ),
    { $set: { party: { $first: "$party" } } },
  ];
  if (!purchase)
    enrich.push(
      lookup(Product, "items.product", user, "catalog", { hsnCode: 1 }),
    );
  const documents = parent
    .aggregate([
      { $match: { ...owned, [date]: range } },
      { $project: documentFields },
      ...enrich,
    ])
    .cursor({ batchSize: 150 });
  for await (const doc of documents) report.consume(doc, purchase);

  // Returns have no owner field. Resolve ownership through the original
  // before reading any line history. Include earlier credits for rounding.
  const adjustments = note
    .aggregate([
      { $match: { ...active, createdAt: range } },
      { $group: { _id: "$" + fk } },
      lookup(parent, "_id", user, "parent", documentFields),
      { $unwind: "$parent" },
      { $replaceWith: "$parent" },
      ...enrich,
      {
        $lookup: {
          from: note.collection.name,
          localField: "_id",
          foreignField: fk,
          pipeline: [
            { $match: { ...active, createdAt: { $lt: end } } },
            { $sort: { createdAt: 1, _id: 1 } },
            {
              $project: {
                items: 1,
                createdAt: 1,
                totalAmount: 1,
                returnNumber: 1,
              },
            },
          ],
          as: "notes",
        },
      },
    ])
    .allowDiskUse(true)
    .cursor({ batchSize: 75 });
  for await (const doc of adjustments)
    report.consume(doc, purchase, doc.notes, start);
}
async function readReport(user, start, end) {
  const report = createReport();
  await readSide(report, user, start, end, false);
  await readSide(report, user, start, end, true);
  return report.finish();
}
module.exports = { readReport };
