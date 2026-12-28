const mongoose = require("mongoose");
const {
  getSalesPredictionOverview,
  getProductSalesPrediction,
} = require("../services/salesPrediction");

const ALLOWED_HORIZONS = new Set([7, 14, 30, 60, 90]);
const ALLOWED_SERVICE_LEVELS = new Set([90, 95, 99]);

function parseQueryOptions(query = {}) {
  const lookbackRaw = query.lookbackDays !== undefined ? Number(query.lookbackDays) : 90;
  const horizonRaw = query.horizonDays !== undefined ? Number(query.horizonDays) : 30;
  const leadTimeRaw = query.leadTimeDays !== undefined ? Number(query.leadTimeDays) : 7;
  const serviceRaw = query.serviceLevel !== undefined ? Number(query.serviceLevel) : 95;
  const includeReturns = query.includeReturns !== "false";

  if (!Number.isInteger(lookbackRaw) || lookbackRaw < 14 || lookbackRaw > 365) {
    const err = new Error("lookbackDays must be an integer between 14 and 365.");
    err.status = 400;
    throw err;
  }
  if (!ALLOWED_HORIZONS.has(horizonRaw)) {
    const err = new Error("horizonDays must be one of 7, 14, 30, 60, or 90.");
    err.status = 400;
    throw err;
  }
  if (!Number.isInteger(leadTimeRaw) || leadTimeRaw < 1 || leadTimeRaw > 60) {
    const err = new Error("leadTimeDays must be an integer between 1 and 60.");
    err.status = 400;
    throw err;
  }
  if (!ALLOWED_SERVICE_LEVELS.has(serviceRaw)) {
    const err = new Error("serviceLevel must be 90, 95, or 99.");
    err.status = 400;
    throw err;
  }

  return {
    lookbackDays: lookbackRaw,
    horizonDays: horizonRaw,
    leadTimeDays: leadTimeRaw,
    serviceLevel: serviceRaw,
    includeReturns,
  };
}

function createSalesPredictionController({
  getOverviewService = getSalesPredictionOverview,
  getProductService = getProductSalesPrediction,
} = {}) {
  async function getOverview(req, res) {
    res.set("Cache-Control", "no-store");
    try {
      const options = parseQueryOptions(req.query);
      const data = await getOverviewService(req.user?.id, options);
      res.status(200).json({ success: true, data });
    } catch (error) {
      res.status(error.status || 500).json({
        success: false,
        message: error.message || "Unable to generate sales predictions.",
      });
    }
  }

  async function getProductDetail(req, res) {
    res.set("Cache-Control", "no-store");
    try {
      const { productId } = req.params;
      if (!mongoose.isValidObjectId(productId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid product ID.",
        });
      }
      const options = parseQueryOptions(req.query);
      const data = await getProductService(req.user?.id, productId, options);
      if (!data) {
        return res.status(404).json({
          success: false,
          message: "Product not found.",
        });
      }
      res.status(200).json({ success: true, data });
    } catch (error) {
      res.status(error.status || 500).json({
        success: false,
        message: error.message || "Unable to load product prediction.",
      });
    }
  }

  return { getOverview, getProductDetail, parseQueryOptions };
}

module.exports = {
  createSalesPredictionController,
  ...createSalesPredictionController(),
};
