const { legacyPurchaseScope } = require("../services/legacyPurchaseScope");
const Supplier = require("../models/Supplier");
const { supplierPayables } = require("../services/supplierPayables");

// Add Supplier
exports.createSupplier = async (req, res) => {
  try {
    const supplierData = { ...req.body };
    if (req.user && req.user.id) {
      supplierData.user = req.user.id;
    }
    const supplier = await Supplier.create(supplierData);

    res.status(201).json({
      success: true,
      supplier,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get All Suppliers
exports.getSuppliers = async (req, res) => {
  try {
    const query = legacyPurchaseScope(req.user.id);
    const suppliers = await Supplier.find(query).sort({
      createdAt: -1,
    });

    res.status(200).json({
      success: true,
      count: suppliers.length,
      suppliers,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get Single Supplier
exports.getSupplierById = async (req, res) => {
  try {
    const supplier = await Supplier.findOne({ _id: req.params.id, ...legacyPurchaseScope(req.user.id) });

    if (!supplier) {
      return res.status(404).json({
        success: false,
        message: "Supplier not found",
      });
    }

    res.status(200).json({
      success: true,
      supplier,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update Supplier
exports.updateSupplier = async (req, res) => {
  try {
    const updates = { ...req.body };
    delete updates.user;
    delete updates._id;
    const supplier = await Supplier.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      updates,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!supplier) {
      return res.status(404).json({
        success: false,
        message: "Supplier not found",
      });
    }

    res.status(200).json({
      success: true,
      supplier,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete Supplier
exports.deleteSupplier = async (req, res) => {
  try {
    const supplier = await Supplier.findOneAndDelete({ _id: req.params.id, user: req.user.id });

    if (!supplier) {
      return res.status(404).json({
        success: false,
        message: "Supplier not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Supplier deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Supplier Outstanding Summary
exports.getSupplierSummary = async (req, res) => {
  try {
    const summary = await supplierPayables(req.user.id, req.params.id);
    if (!summary) return res.status(404).json({ success: false, message: "Supplier not found" });
    res.set("Cache-Control", "no-store");
    res.status(200).json({ success: true, ...summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
