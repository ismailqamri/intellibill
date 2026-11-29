const Delivery = require("../models/WhatsAppInvoiceDelivery");
const service = require("./whatsappInvoiceDeliveryService");
const webhook = require("./whatsappInvoiceDeliveryWebhook");
function createInvoiceDeliveryWorker(deps = {}) {
    const Model = deps.Delivery || Delivery, dispatch = deps.dispatch || service.dispatch, reconcile = deps.reconcile || webhook.reconcile;
    let running = false;
    async function tick() {
        if (running)
            return;
        running = true;
        try {
            await reconcile();
            const jobs = await Model.find({ status: "queued", outcome: "pending", dispatchStartedAt: { $exists: false } }).sort({ createdAt: 1 }).limit(10).select("_id");
            for (const job of jobs) {
                try {
                    await dispatch(job._id);
                }
                catch {
                    console.error("Invoice delivery worker: attempt could not finish; reservation retained.");
                }
            }
        }
        catch {
            console.error("Invoice delivery worker: storage unavailable; no automatic resend of claimed work.");
        }
        finally {
            running = false;
        }
    }
    return { tick };
}
function startInvoiceDeliveryWorker() { const worker = createInvoiceDeliveryWorker(); const timer = setInterval(() => void worker.tick(), 15000); timer.unref(); return () => clearInterval(timer); }
module.exports = { createInvoiceDeliveryWorker, startInvoiceDeliveryWorker };
