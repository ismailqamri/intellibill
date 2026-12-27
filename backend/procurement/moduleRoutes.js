const express = require('express');
const { createService } = require('./service');
const { ProcurementError } = require('./validation');
const { keys } = require('./input');
function createModuleRouter({ service = createService() } = {}) {
    const router = express.Router(), active = new Set();
    router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    function endpoint(action, mutate = false, status = 200) {
        return async (req, res) => {
            const owner = req.procurementOwnerId, key = String(owner);
            let acquired = false;
            try {
                if (mutate) {
                    if (active.has(key) || active.size >= 50) throw new ProcurementError('GENERATION_BUSY', 'Another procurement write is running. Retry shortly.', 429);
                    active.add(key); acquired = true;
                    keys(req.query, []);
                }
                const result = await action(owner, req);
                return res.status(status).json({ success: true, data: result });
            } catch (error) {
                if (error instanceof ProcurementError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
                if (error.code === 11000) return res.status(409).json({ success: false, code: 'POLICY_CONFLICT', message: 'This supplier relationship already exists, or another active preferred supplier is configured. Update that policy first.' });
                if (error.name === 'ValidationError' || error.name === 'StrictModeError') return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'Invalid procurement record.' });
                return res.status(503).json({ success: false, code: 'PROCUREMENT_UNAVAILABLE', message: 'Procurement storage is temporarily unavailable. No inventory or purchases were changed.' });
            } finally { if (acquired) active.delete(key); }
        };
    }
    const detail = method => (owner, req) => { keys(req.query, []); return service[method](owner, req.params.id); };
    router.get('/catalog', endpoint((owner, req) => service.catalog(owner, req.query)));
    router.get('/forecasts', endpoint((owner, req) => service.listRuns(owner, req.query)));
    router.post('/forecasts/generate', endpoint((owner, req) => service.generate(owner, req.body), true, 201));
    router.post('/forecasts/backtest', endpoint((owner, req) => service.evaluate(owner, req.body), true));
    router.get('/forecasts/:id', endpoint(detail('getRun')));
    router.get('/supplier-policies', endpoint((owner, req) => service.listPolicies(owner, req.query)));
    router.post('/supplier-policies', endpoint((owner, req) => service.savePolicy(owner, req.body), true, 201));
    router.put('/supplier-policies/:id', endpoint((owner, req) => service.savePolicy(owner, req.body, req.params.id), true));
    router.delete('/supplier-policies/:id', endpoint((owner, req) => { keys(req.body || {}, []); return service.deletePolicy(owner, req.params.id); }, true));
    router.get('/recommendations', endpoint((owner, req) => service.listRecommendations(owner, req.query)));
    router.post('/recommendations/generate', endpoint((owner, req) => service.recommendations(owner, req.body), true, 201));
    router.get('/recommendations/:id', endpoint(detail('getRecommendation')));
    router.patch('/recommendations/:id/status', endpoint((owner, req) => service.changeStatus(owner, req.params.id, req.body), true));
    return router;
}
module.exports = { createModuleRouter };
