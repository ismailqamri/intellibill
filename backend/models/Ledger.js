const mongoose = require("mongoose");

const ledgerSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    paymentDate: Date,
    settlementId: mongoose.Schema.Types.ObjectId,
    reference: { type: String, default: "" },
    type: {
      type: String,
      enum: ["CREDIT", "DEBIT", "ADJUSTMENT"],
      required: true,
    },

    amount: {
      type: Number,
      required: true,
    },

    paymentMethod: {
      type: String,
      enum: ["cash", "upi", "bank", "card", "credit", "cheque", "non_cash"],
      validate: {
        validator(value) { return (this.type === "ADJUSTMENT") === (value === "non_cash"); },
        message: "Adjustments must use the non-cash method and cannot be cash credits or debits",
      },
      required: true,
    },

    source: {
      type: String,
      required: true,
    },

    sourceId: {
      type: mongoose.Schema.Types.ObjectId,
    },

    description: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Ledger", ledgerSchema);
