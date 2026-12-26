const mongoose = require("mongoose");

const invoiceItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true,
  },

  productName: {
    type: String,
    required: true,
  },

  quantity: {
    type: Number,
    required: true,
  },

  rate: {
    type: Number,
    required: true,
  },

  gstRate: {
    type: Number,
    required: true,
  },

  amount: {
    type: Number,
    required: true,
  },

  hsnCode: {
    type: String,
    default: "",
  },
});

const invoiceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    status: { type: String, enum: ["ISSUED", "CANCELLED"], default: "ISSUED" },
    cancelledAt: Date,

    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
    },

    invoiceDate: {
      type: Date,
      default: Date.now,
    },

    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
    },

    customerName: {
      type: String,
      default: "",
    },

    customerPhone: {
      type: String,
      default: "",
    },

    items: {
      type: [invoiceItemSchema],
      required: true,
      validate: [
        (val) => val.length > 0,
        "Invoice must contain at least one item",
      ],
    },

    taxableAmount: {
      type: Number,
      required: true,
    },

    cgst: {
      type: Number,
      default: 0,
    },

    sgst: {
      type: Number,
      default: 0,
    },

    igst: {
      type: Number,
      default: 0,
    },

    totalTax: {
      type: Number,
      required: true,
    },

    grandTotal: {
      type: Number,
      required: true,
    },

    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Only set on the first new receipt for an aggregate-only legacy invoice.
    legacyPaidAmount: { type: Number, min: 0 },

    advanceUsed: {
      type: Number,
      default: 0,
      min: 0,
    },

    payments: [
      {
        method: {
          type: String,
          enum: ["cash", "upi", "bank", "card", "credit", "cheque"],
          required: true,
        },

        amount: {
          type: Number,
          required: true,
          min: 0.01,
        },

        requestId: String,
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        reference: {
          type: String,
          default: "",
        },

        paidAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    settlementAdjustments: [{
      requestId: { type: String, required: true },
      originalBalance: { type: Number, required: true, min: 0 },
      actualPayment: { type: Number, required: true, min: 0.01 },
      adjustmentAmount: { type: Number, required: true, min: 0 },
      reasonCategory: { type: String, required: true, enum: ["Customer settlement discount", "Sales rate difference", "Other approved adjustment"] },
      reason: { type: String, required: true, maxlength: 500 },
      date: { type: Date, required: true },
      user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      confirmedAt: { type: Date, required: true },
    }],

    balanceAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    paymentStatus: {
      type: String,
      enum: ["PAID", "PARTIAL", "PENDING", "SETTLED"],
      default: "PENDING",
    },

    dueDate: {
      type: Date,
    },

    notes: {
      type: String,
      default: "",
    },

    pdfUrl: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Invoice", invoiceSchema);
