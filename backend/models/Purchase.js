const mongoose = require("mongoose");

const purchaseItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
  },

  productName: {
    type: String,
    required: true,
  },

  quantity: {
    type: Number,
    required: true,
  },

  purchaseUnit: String,
  baseUnit: String,
  conversionFactor: Number,
  inventoryQuantity: Number,

  rate: {
    type: Number,
    required: true,
  },

  discountPercent: {
    type: Number,
    default: 0,
    min: 0,
  },

  discountAmount: {
    type: Number,
    default: 0,
    min: 0,
  },

  gstRate: {
    type: Number,
    default: 0,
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

const purchaseAdditionalChargeSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
  },

  hsnCode: {
    type: String,
    default: "",
  },

  gstRate: {
    type: Number,
    default: 0,
  },

  amount: {
    type: Number,
    required: true,
    min: 0,
  },

  taxTreatment: { type: String, enum: ["taxable", "non_taxable"] },

  type: {
    type: String,
    default: "charge",
  },
});

const purchaseSchema = new mongoose.Schema(
  {
    creationKey: { type: String, select: false },
    creationDigest: { type: String, select: false },

    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      required: true,
    },

    billNumber: {
      type: String,
      required: true,
    },

    purchaseDate: {
      type: Date,
      default: Date.now,
    },

    items: {
      type: [purchaseItemSchema],
      required: true,
      validate: [
        (val) => val.length > 0,
        "Purchase must contain at least one item",
      ],
    },

    additionalCharges: {
      type: [purchaseAdditionalChargeSchema],
      default: [],
    },

    taxableAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    cgst: {
      type: Number,
      default: 0,
      min: 0,
    },

    sgst: {
      type: Number,
      default: 0,
      min: 0,
    },

    igst: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalTax: {
      type: Number,
      required: true,
      min: 0,
    },

    taxMode: { type: String, enum: ["intra", "inter"] },
    beforeRoundOff: Number,
    supplierInvoiceTotal: Number,

    roundOff: {
      type: Number,
      default: 0,
    },

    grandTotal: {
      type: Number,
      required: true,
      min: 0,
    },

    payments: [
      {
        method: {
          type: String,
          enum: ["cash", "upi", "bank", "card", "cheque"],
        },

        amount: {
          type: Number,
          required: true,
          min: 0.01,
        },

        requestId: { type: String },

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
      reasonCategory: { type: String, required: true, enum: ["Supplier settlement discount", "Purchase rate difference", "Other approved adjustment"] },
      reason: { type: String, required: true, maxlength: 500 },
      date: { type: Date, required: true },
      user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      confirmedAt: { type: Date, required: true },
    }],

    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    creditUsed: {
      type: Number,
      default: 0,
      min: 0,
    },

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

    billFileUrl: {
      type: String,
      default: "",
    },

    billOriginalName: {
      type: String,
      default: "",
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
  }
);

purchaseSchema.index(
  { user: 1, creationKey: 1 },
  { unique: true, partialFilterExpression: { creationKey: { $type: "string" } } }
);

module.exports = mongoose.model("Purchase", purchaseSchema);
