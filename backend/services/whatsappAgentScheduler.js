const Settings = require("../models/WhatsAppSettings");
const User = require("../models/User");
const { weeklySlot } = require("../utils/whatsapp");
const defaultSession = require("./whatsappAgentSession");
const defaultAgentService = require("./whatsappAgentService");

function createWhatsAppAgentScheduler(deps = {}) {
  const db = { Settings, User, ...deps };
  const session = deps.session || defaultSession;
  const runSweep = deps.runReminderAgentSweep || defaultAgentService.runReminderAgentSweep;
  let running = false;

  async function tick(now = new Date()) {
    if (running) return;
    running = true;
    try {
      const connectedUserIds = session.listConnectedUserIds();
      if (!connectedUserIds.length) return;

      const settingsList = await db.Settings.find({
        user: { $in: connectedUserIds },
        agentWeeklyEnabled: true,
      }).lean();

      for (const setting of settingsList) {
        if (!weeklySlot(setting, now)) continue;
        if (!(await db.User.exists({ _id: setting.user }))) continue;
        try {
          await runSweep(String(setting.user), {
            dryRun: false,
            source: "weekly",
            limit: 20,
            respectBusinessHours: true,
          });
        } catch {
          console.error("WhatsApp Agent scheduler: sweep failed for user; continuing safely.");
        }
      }
    } catch {
      console.error("WhatsApp Agent scheduler: database unavailable; next tick will recheck.");
    } finally {
      running = false;
    }
  }

  return { tick };
}

function startWhatsAppAgentScheduler() {
  const scheduler = createWhatsAppAgentScheduler();
  const timer = setInterval(() => void scheduler.tick(), 60000);
  if (typeof timer.unref === "function") timer.unref();
  return () => clearInterval(timer);
}

module.exports = { createWhatsAppAgentScheduler, startWhatsAppAgentScheduler };
