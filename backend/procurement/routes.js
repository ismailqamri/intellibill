const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/rbacMiddleware");
const { createVerifyOwner } = require("./auth");
const { parseHistoryQuery, ProcurementError } = require("./validation");
const { getHistory } = require("./demandHistoryService");
function createProcurementRouter({ history = getHistory, verifyOwner = createVerifyOwner(), now = () => new Date(), moduleService } = {}) {
    const router = express.Router();
    router.use(protect, requirePermission("procurement:read"), verifyOwner);
    const retrieve = single => async (req, res) => {
        res.set("Cache-Control", "no-store");
        try {
            const range = parseHistoryQuery(req.query, single ? req.params.productId : undefined, now());
            const result = await history(req.procurementOwnerId, range);
            res.json({ success: true, ...result });
        }
        catch (error) {
            if (error instanceof ProcurementError)
                return res.status(error.status).json({ success: false, code: error.code, message: error.message });
            return res.status(503).json({ success: false, code: "HISTORY_UNAVAILABLE", message: "Demand history is temporarily unavailable. No stock or business records were changed." });
        }
    };
    router.get("/products/:productId/demand-history", retrieve(true));
    router.get("/demand-history", retrieve(false));
    router.use(require("./moduleRoutes").createModuleRouter({ service: moduleService || require("./service").createService({ now }) }));
    return router;
}
module.exports = { createProcurementRouter, router: createProcurementRouter() };
