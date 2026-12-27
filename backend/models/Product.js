const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    purchaseMatchKey: { type: String, select: false },

    category: String,

    price: Number,

    stock: {
      type: Number,
      default: 0,
    },

    unit: {
      type: String,
      trim: true,
    },

    purchaseUnit: { type: String, trim: true, maxlength: 40 },
    purchaseConversionFactor: {
      type: Number,
      validate: value => Number.isFinite(value) && value > 0,
    },

    reorderLevel: {
      type: Number,
      default: 10,
    },

    supplier: {
      type: String,
      default: "",
    },

    gstRate: {
      type: Number,
      default: 18,
    },
    hsnCode: {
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

productSchema.index(
  { user: 1, purchaseMatchKey: 1 },
  { unique: true, partialFilterExpression: { purchaseMatchKey: { $type: "string" } } }
);

module.exports = mongoose.model("Product", productSchema);
