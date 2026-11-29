const Settings = require("../models/WhatsAppSettings");
const Invoice = require("../models/Invoice");
const Reminder = require("../models/WhatsAppReminder");
const User = require("../models/User");
const { getWhatsAppConfig } = require("../config/whatsapp");
const { weeklySlot, weekKey } = require("../utils/whatsapp");
const { attempt } = require("./whatsappReminderService");
const { reconcile } = require("./whatsappWebhookService");
function createScheduler(deps = {}) {
    const db = { Settings, Invoice, Reminder, User, ...deps };
    const send = deps.attempt || attempt;
    const getConfig = deps.getConfig || getWhatsAppConfig;
    const recover = deps.reconcile || reconcile;
    let running = false;
    async function tick(now = new Date()) {
        if (running)
            return;
        running = true;
        try {
            await recover();
            const config = getConfig();
            if (!config.schedulerEnabled)
                return;
            const settings = await db.Settings.find({ weeklyEnabled: true });
            let budget = 20;
            for (const setting of settings) {
                if (!weeklySlot(setting, now))
                    continue;
                if (config.mode !== "dry-run" && String(setting.user) !== config.ownerId)
                    continue;
                if (!await db.User.exists({ _id: setting.user }))
                    continue;
                const cursor = db.Invoice.find({ user: setting.user, balanceAmount: { $gt: 0 }, paymentStatus: { $ne: "PAID" } }).sort({ _id: 1 }).cursor();
                try {
                    for await (const invoice of cursor) {
                        const dedupeKey = `${config.mode}:${setting.user}:${invoice._id}:${weekKey(now, setting.timezone)}`;
                        if (await db.Reminder.exists({ dedupeKey }))
                            continue;
                        if (budget <= 0)
                            return;
                        try {
                            const result = await send(setting.user, String(invoice._id), "weekly");
                            if (result.reminder)
                                budget--;
                        }
                        catch {
                            console.error("WhatsApp scheduler: an invoice attempt failed; continuing safely.");
                        }
                    }
                }
                finally {
                    await cursor.close();
                }
            }
        }
        catch {
            console.error("WhatsApp scheduler: database or configuration unavailable; next tick will recheck.");
        }
        finally {
            running = false;
        }
    }
    return { tick };
}
function startWhatsAppScheduler() {
    const scheduler = createScheduler();
    const timer = setInterval(() => void scheduler.tick(), 60000);
    timer.unref();
    // No startup dispatch. A future tick runs only if explicitly enabled.
    return () => clearInterval(timer);
}
module.exports = { createScheduler, startWhatsAppScheduler };
