const { legacyPurchaseScope: customerRecordScope } = require("../services/legacyPurchaseScope");
const { customerReceivables } = require("../services/customerReceivables");
const Customer = require("../models/Customer");

// Create Customer
exports.createCustomer = async (req, res) => {
  try {
    const customer = await Customer.create({ ...req.body, user: req.user.id });

    res.status(201).json({
      success: true,
      customer,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get All Customers
exports.getCustomers = async (req, res) => {
  try {
    const customers = await Customer.find(customerRecordScope(req.user.id)).sort({ createdAt: -1 });

    res.json({
      success: true,
      count: customers.length,
      customers,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get Single Customer
exports.getCustomer = async (req, res) => {
  try {
    const customer = await Customer.findOne({ _id: req.params.id, ...customerRecordScope(req.user.id) });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    res.json({
      success: true,
      customer,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update Customer
exports.updateCustomer = async (req, res) => {
  try {
    const updates = { ...req.body };
    delete updates.user;
    delete updates._id;
    const customer = await Customer.findOneAndUpdate(
      { _id: req.params.id, ...customerRecordScope(req.user.id) },
      updates,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    res.json({
      success: true,
      customer,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete Customer
exports.deleteCustomer = async (req, res) => {
  try {
    const customer = await Customer.findOneAndDelete({ _id: req.params.id, ...customerRecordScope(req.user.id) });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    res.json({
      success: true,
      message: "Customer deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Customer Summary
exports.getCustomerSummary = async (req, res) => {
  try {
    const summary = await customerReceivables(req.user.id, req.params.id);
    if (!summary) return res.status(404).json({ success: false, message: "Customer not found" });
    res.set("Cache-Control", "no-store").status(200).json({ success: true, ...summary, summary });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Customer summary could not be loaded" });
  }
};
