const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const { getOverview, getProductDetail } = require("../controllers/salesPredictionController");

function createSalesPredictionRouter({
  authMiddleware = protect,
  permissionMiddleware = requirePermission("reports:read"),
  controllers = { getOverview, getProductDetail },
} = {}) {
  const router = express.Router();
  router.use(authMiddleware, permissionMiddleware);

  router.get("/overview", controllers.getOverview);
  router.get("/products/:productId", controllers.getProductDetail);

  return router;
}

module.exports = {
  createSalesPredictionRouter,
  router: createSalesPredictionRouter(),
};
