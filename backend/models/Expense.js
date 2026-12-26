const mongoose = require("mongoose");

const expenseSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    requestId: String,

    title: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      enum: [
        "Delivery",
        "Fuel",
        "Salary",
        "Rent",
        "Electricity",
        "Internet",
        "Personal Withdrawal",
        "Purchase Expense",
        "Maintenance",
        "Other",
      ],
      required: true,
    },

    amount: {
      type: Number,
      required: true,
    },

    paymentMethod: {
      type: String,
      enum: ["cash", "upi", "bank", "card"],
      required: true,
    },

    withdrawnBy: {
      type: String,
      default: "",
    },

    notes: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

// Ownerless legacy documents do not have a request ID and are outside this index.
expenseSchema.index(
  { user: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: "string" } } }
);

module.exports = mongoose.model("Expense", expenseSchema);
