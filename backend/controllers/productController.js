const { validateProductConversion } = require("../services/purchaseReconciliation");
const Product = require("../models/Product");
const { createPurchaseProduct, productNameKey } = require("../services/purchaseProductCreation");

exports.createProduct = async (req, res) => {
  try {
    if (req.body?.purchaseEntry === true) {
      const result = await createPurchaseProduct(req.user?.id, req.body);
      if (result.matches) {
        return res.status(409).json({
          success: false,
          message: "A product with that name already exists. Choose a matching product from the list.",
          matches: result.matches,
        });
      }
      const product = result.product.toObject ? result.product.toObject() : result.product;
      delete product.purchaseMatchKey;
      return res.status(result.reused ? 200 : 201).json({ success: true, product, reused: result.reused });
    }

    const productData = { ...req.body };
    delete productData.purchaseMatchKey;
    if (req.user && req.user.id) {
      productData.user = req.user.id;
    }
    if (!String(productData.category ?? "").trim() || productData.price == null || productData.price === "") {
      return res.status(400).json({ success: false, message: "Category and selling price are required." });
    }
    validateProductConversion(productData);
    const product = await Product.create(productData);

    res.status(201).json({
      success: true,
      product,
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
};
// Get All Products
exports.getProducts = async (req, res) => {
  try {
    const query = req.user?.id
      ? { $or: [{ user: req.user.id }, { user: { $exists: false } }] }
      : {};
    const records = await Product.find(query);
    const products = records.map(product => {
      const data = product.toObject();
      // Hydration supplies a default zero when a legacy record has no stored stock.
      if (product.$isDefault("stock")) data.stockRecorded = false;
      return data;
    });

    res.json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get Single Product
exports.getProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    res.json({
      success: true,
      product,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update Product
exports.updateProduct = async (req, res) => {
  try {
    const changes = { ...req.body };
    delete changes.purchaseMatchKey;
    if (changes.$set) delete changes.$set.purchaseMatchKey;
    const existing = await Product.findOne({
      _id: req.params.id, $or: [{ user: req.user?.id }, { user: { $exists: false } }],
    }).select("+purchaseMatchKey").lean();
    if (!existing) return res.status(404).json({ success: false, message: "Product not found." });
    validateProductConversion(changes, existing);
    if (typeof changes.name === "string") {
      if (existing?.purchaseMatchKey && productNameKey(changes.name) !== existing.purchaseMatchKey) {
        changes.$unset = { ...changes.$unset, purchaseMatchKey: 1 };
      }
    }
    const product = await Product.findByIdAndUpdate(
      req.params.id,
      changes,
      { new: true }
    );

    res.json({
      success: true,
      product,
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete Product
exports.deleteProduct = async (req, res) => {
  try {
    await Product.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: "Product deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
