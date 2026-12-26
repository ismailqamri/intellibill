const Product = require("../models/Product");

exports.createProduct = async (req, res) => {
  try {
    const productData = { ...req.body };
    if (req.user && req.user.id) {
      productData.user = req.user.id;
    }
    const product = await Product.create(productData);

    res.status(201).json({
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
    const product = await Product.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true }
    );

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