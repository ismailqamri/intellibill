const fs = require("node:fs");
const path = require("node:path");
const { normalizeIndianNumber } = require("../utils/whatsapp");
const { WhatsAppError } = require("./whatsappService");

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const DEFAULT_SESSIONS_ROOT = path.join(__dirname, "../uploads/whatsapp-agent-sessions");
const MAX_PDF_BYTES = 5 * 1024 * 1024;

function assertValidUserId(userId) {
  const id = String(userId || "");
  if (!OBJECT_ID_RE.test(id)) {
    throw new WhatsAppError("INVALID_USER", "A valid user ID is required for WhatsApp Agent.");
  }
  return id;
}

function extractPhoneFromJid(jid) {
  if (typeof jid !== "string") return null;
  const userPart = jid.split("@")[0] || "";
  const phone = userPart.split(":")[0].replace(/\D/g, "");
  return phone || null;
}

function mapReceiptStatus(numericStatus) {
  if (numericStatus === 2) return "sent";
  if (numericStatus === 3) return "delivered";
  if (numericStatus === 4 || numericStatus === 5) return "read";
  return null;
}

async function defaultLoadBaileys() {
  const mod = await import("@whiskeysockets/baileys");
  const makeWASocket = mod.default?.default || mod.makeWASocket || mod.default;
  const useMultiFileAuthState = mod.useMultiFileAuthState || mod.default?.useMultiFileAuthState;
  const fetchLatestBaileysVersion =
    mod.fetchLatestBaileysVersion || mod.default?.fetchLatestBaileysVersion;
  const DisconnectReason = mod.DisconnectReason || mod.default?.DisconnectReason || { loggedOut: 401 };
  const Browsers = mod.Browsers || mod.default?.Browsers;
  if (typeof makeWASocket !== "function" || typeof useMultiFileAuthState !== "function") {
    throw new Error("Unable to initialize @whiskeysockets/baileys exports.");
  }
  return { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers };
}

async function defaultQrToDataUrl(qrString) {
  const QRCode = require("qrcode");
  return QRCode.toDataURL(qrString, { width: 280, margin: 2 });
}

function defaultLogger() {
  try {
    const pino = require("pino");
    return pino({ level: "silent" });
  } catch {
    return undefined;
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === "function") t.unref();
  });
}

function createAgentSessionManager(deps = {}) {
  const sessionsRoot = deps.sessionsRoot || DEFAULT_SESSIONS_ROOT;
  const loadBaileys = deps.loadBaileys || defaultLoadBaileys;
  const qrToDataUrl = deps.qrToDataUrl || defaultQrToDataUrl;
  const createLogger = deps.createLogger || defaultLogger;
  const minDelayMs = Number.isFinite(deps.minDelayMs) ? deps.minDelayMs : 3500;
  const jitterMs = Number.isFinite(deps.jitterMs) ? deps.jitterMs : 1200;
  const maxReconnects = Number.isFinite(deps.maxReconnects) ? deps.maxReconnects : 5;
  const sleepImpl = deps.sleep || sleep;
  const randomImpl = deps.random || Math.random;

  const sessions = new Map();
  const receiptListeners = new Set();

  function onReceipt(listener) {
    receiptListeners.add(listener);
    return () => receiptListeners.delete(listener);
  }

  function sessionDir(userId) {
    const safeId = assertValidUserId(userId);
    const resolved = path.resolve(sessionsRoot, safeId);
    const rootResolved = path.resolve(sessionsRoot);
    if (!resolved.startsWith(rootResolved + path.sep)) {
      throw new WhatsAppError("INVALID_USER", "Invalid session path.");
    }
    return resolved;
  }

  function hasSavedCredentials(userId) {
    try {
      const credsPath = path.join(sessionDir(userId), "creds.json");
      return fs.existsSync(credsPath);
    } catch {
      return false;
    }
  }

  function getOrCreateEntry(userId) {
    const safeId = assertValidUserId(userId);
    let entry = sessions.get(safeId);
    if (!entry) {
      entry = {
        userId: safeId,
        socket: null,
        status: "disconnected",
        qrDataUrl: null,
        qrUpdatedAt: null,
        phoneNumber: null,
        displayName: null,
        connectedAt: null,
        lastError: null,
        reconnectAttempts: 0,
        reconnectTimer: null,
        manualClose: false,
        sendChain: Promise.resolve(),
        queueLength: 0,
        lastSentAt: 0,
      };
      sessions.set(safeId, entry);
    }
    return entry;
  }

  function getStatus(userId) {
    const safeId = assertValidUserId(userId);
    const entry = sessions.get(safeId);
    if (!entry) {
      return {
        status: "disconnected",
        connected: false,
        hasSavedSession: hasSavedCredentials(safeId),
        qrDataUrl: null,
        qrUpdatedAt: null,
        phoneNumber: null,
        displayName: null,
        connectedAt: null,
        lastError: null,
        queueLength: 0,
      };
    }
    return {
      status: entry.status,
      connected: entry.status === "connected" && !!entry.socket,
      hasSavedSession: hasSavedCredentials(safeId),
      qrDataUrl: entry.status === "qr_ready" ? entry.qrDataUrl : null,
      qrUpdatedAt: entry.status === "qr_ready" ? entry.qrUpdatedAt : null,
      phoneNumber: entry.phoneNumber,
      displayName: entry.displayName,
      connectedAt: entry.connectedAt,
      lastError: entry.lastError,
      queueLength: entry.queueLength,
    };
  }

  function clearReconnectTimer(entry) {
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
  }

  function removeSessionFiles(userId) {
    try {
      const dir = sessionDir(userId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }

  async function emitReceipt(payload) {
    for (const listener of receiptListeners) {
      try {
        await listener(payload);
      } catch {
        // Never allow receipt persistence errors to crash the socket listener
      }
    }
  }

  async function connect(userId) {
    const entry = getOrCreateEntry(userId);
    clearReconnectTimer(entry);

    if (entry.status === "connected" && entry.socket) {
      return getStatus(userId);
    }
    if (entry.status === "connecting" || entry.status === "qr_ready") {
      return getStatus(userId);
    }

    entry.manualClose = false;
    entry.status = "connecting";
    entry.lastError = null;
    entry.qrDataUrl = null;

    try {
      const dir = sessionDir(userId);
      fs.mkdirSync(dir, { recursive: true });

      const {
        makeWASocket,
        useMultiFileAuthState,
        fetchLatestBaileysVersion,
        DisconnectReason,
        Browsers,
      } = await loadBaileys();

      const { state, saveCreds } = await useMultiFileAuthState(dir);
      let version;
      if (typeof fetchLatestBaileysVersion === "function") {
        try {
          const latest = await fetchLatestBaileysVersion();
          if (latest?.version) version = latest.version;
        } catch {
          // Fall back to Baileys bundled WA Web version if offline check fails
        }
      }

      const socketConfig = {
        auth: state,
        printQRInTerminal: false,
        logger: createLogger(),
        syncFullHistory: false,
        markOnlineOnConnect: false,
      };
      if (version) socketConfig.version = version;
      if (Browsers?.macOS) {
        socketConfig.browser = Browsers.macOS("IntelliBill");
      }

      const sock = makeWASocket(socketConfig);
      entry.socket = sock;

      sock.ev.on("creds.update", async () => {
        try {
          await saveCreds();
        } catch {
          // Ignore transient credential flush failure
        }
      });

      sock.ev.on("connection.update", async (update) => {
        if (entry.socket !== sock) return;
        const { connection, lastDisconnect, qr } = update || {};

        if (qr) {
          try {
            const renderedQr = await qrToDataUrl(qr);
            if (entry.socket !== sock || entry.status === "connected" || entry.manualClose) return;
            entry.qrDataUrl = renderedQr;
            entry.qrUpdatedAt = new Date().toISOString();
            entry.status = "qr_ready";
            entry.lastError = null;
          } catch {
            if (entry.socket !== sock || entry.status === "connected") return;
            entry.lastError = "Could not render WhatsApp QR code.";
            entry.status = "error";
          }
        }

        if (connection === "open") {
          entry.status = "connected";
          entry.qrDataUrl = null;
          entry.qrUpdatedAt = null;
          entry.lastError = null;
          entry.reconnectAttempts = 0;
          entry.connectedAt = new Date().toISOString();
          entry.phoneNumber = extractPhoneFromJid(sock.user?.id);
          entry.displayName = sock.user?.name || null;
        }

        if (connection === "close") {
          const statusCode =
            lastDisconnect?.error?.output?.statusCode ||
            lastDisconnect?.error?.statusCode;
          const loggedOutCode = DisconnectReason?.loggedOut ?? 401;
          entry.socket = null;
          entry.qrDataUrl = null;

          if (entry.manualClose) {
            entry.status = "disconnected";
            return;
          }

          if (statusCode === loggedOutCode) {
            removeSessionFiles(entry.userId);
            entry.status = "logged_out";
            entry.phoneNumber = null;
            entry.displayName = null;
            entry.connectedAt = null;
            entry.lastError = "WhatsApp session was logged out from your phone. Scan a new QR code to reconnect.";
            return;
          }

          if (entry.reconnectAttempts < maxReconnects) {
            entry.reconnectAttempts += 1;
            entry.status = "connecting";
            const delay = Math.min(15000, 1500 * entry.reconnectAttempts);
            entry.reconnectTimer = setTimeout(() => {
              entry.reconnectTimer = null;
              entry.status = "disconnected";
              void connect(entry.userId);
            }, delay);
            if (typeof entry.reconnectTimer.unref === "function") {
              entry.reconnectTimer.unref();
            }
          } else {
            entry.status = "error";
            entry.lastError = "WhatsApp connection dropped repeatedly. Click Connect WhatsApp to try again.";
          }
        }
      });

      sock.ev.on("messages.update", async (updates) => {
        if (!Array.isArray(updates)) return;
        for (const item of updates) {
          const rawId = item?.key?.id;
          const mapped = mapReceiptStatus(item?.update?.status);
          if (rawId && mapped) {
            await emitReceipt({
              userId: entry.userId,
              rawMessageId: rawId,
              messageId: `wa_agent:${rawId}`,
              status: mapped,
            });
          }
        }
      });

      return getStatus(userId);
    } catch (error) {
      entry.socket = null;
      entry.status = "error";
      entry.lastError = error instanceof Error ? error.message : "Failed to initialize WhatsApp Agent.";
      throw new WhatsAppError("AGENT_INIT_FAILED", entry.lastError);
    }
  }

  async function disconnect(userId) {
    const entry = getOrCreateEntry(userId);
    clearReconnectTimer(entry);
    entry.manualClose = true;
    const sock = entry.socket;
    entry.socket = null;
    entry.qrDataUrl = null;
    entry.qrUpdatedAt = null;
    entry.status = "disconnected";
    if (sock) {
      try {
        if (typeof sock.end === "function") sock.end(undefined);
      } catch {
        // Ignore close errors
      }
    }
    return getStatus(userId);
  }

  async function logout(userId) {
    const entry = getOrCreateEntry(userId);
    clearReconnectTimer(entry);
    entry.manualClose = true;
    const sock = entry.socket;
    entry.socket = null;
    entry.qrDataUrl = null;
    entry.qrUpdatedAt = null;
    entry.phoneNumber = null;
    entry.displayName = null;
    entry.connectedAt = null;
    entry.lastError = null;
    entry.status = "disconnected";

    if (sock) {
      try {
        if (typeof sock.logout === "function") await sock.logout();
      } catch {
        // Best-effort remote unlink
      }
      try {
        if (typeof sock.end === "function") sock.end(undefined);
      } catch {
        // Ignore close errors
      }
    }

    removeSessionFiles(entry.userId);
    return getStatus(userId);
  }

  function enqueueSend(userId, fn) {
    const entry = getOrCreateEntry(userId);
    entry.queueLength += 1;

    const run = async () => {
      try {
        if (minDelayMs > 0 && entry.lastSentAt > 0) {
          const elapsed = Date.now() - entry.lastSentAt;
          const targetDelay = minDelayMs + Math.floor(randomImpl() * Math.max(jitterMs, 0));
          if (elapsed < targetDelay) {
            await sleepImpl(targetDelay - elapsed);
          }
        }
        const result = await fn(entry);
        entry.lastSentAt = Date.now();
        return result;
      } finally {
        entry.queueLength = Math.max(0, entry.queueLength - 1);
      }
    };

    const next = entry.sendChain.then(run, run);
    entry.sendChain = next.catch(() => {});
    return next;
  }

  async function resolveVerifiedJid(sock, normalizedRecipient) {
    const defaultJid = `${normalizedRecipient}@s.whatsapp.net`;
    if (typeof sock.onWhatsApp === "function") {
      let check;
      try {
        check = await sock.onWhatsApp(defaultJid);
      } catch {
        // If presence lookup transiently fails, do not fabricate registration failure
        return defaultJid;
      }
      if (Array.isArray(check)) {
        const match = check.find((row) => row && row.exists);
        if (!match) {
          throw new WhatsAppError(
            "NOT_ON_WHATSAPP",
            "This customer number is not registered on WhatsApp."
          );
        }
        return match.jid || defaultJid;
      }
    }
    return defaultJid;
  }

  async function sendText(userId, { recipient, text, beforeSend = async () => {} }) {
    const normalized = normalizeIndianNumber(recipient);
    if (!normalized) {
      throw new WhatsAppError("INVALID_WHATSAPP_NUMBER", "A valid Indian WhatsApp mobile number is required.");
    }
    const cleanText = String(text || "").trim();
    if (!cleanText) {
      throw new WhatsAppError("EMPTY_MESSAGE", "Message text cannot be empty.");
    }

    return enqueueSend(userId, async (entry) => {
      if (entry.status !== "connected" || !entry.socket) {
        throw new WhatsAppError(
          "AGENT_NOT_CONNECTED",
          "WhatsApp Agent is not connected. Open WhatsApp Agent and scan the QR code first."
        );
      }
      const sock = entry.socket;
      const jid = await resolveVerifiedJid(sock, normalized);
      await beforeSend();

      let response;
      try {
        response = await sock.sendMessage(jid, { text: cleanText });
      } catch {
        throw new WhatsAppError(
          "DELIVERY_UNCERTAIN",
          "WhatsApp Agent send failed or timed out mid-flight. Check your WhatsApp chat before retrying.",
          true
        );
      }

      const rawMessageId = response?.key?.id;
      if (typeof rawMessageId !== "string" || !rawMessageId) {
        throw new WhatsAppError(
          "DELIVERY_UNCERTAIN",
          "WhatsApp returned no message ID. Check your WhatsApp chat before retrying.",
          true
        );
      }

      return {
        simulated: false,
        messageId: `wa_agent:${rawMessageId}`,
        rawMessageId,
        recipient: normalized,
        sentAt: new Date(),
      };
    });
  }

  async function sendDocument(
    userId,
    { recipient, pdf, filename, caption = "", beforeSend = async () => {} }
  ) {
    const normalized = normalizeIndianNumber(recipient);
    if (!normalized) {
      throw new WhatsAppError("INVALID_NUMBER", "A valid Indian customer WhatsApp number is required.");
    }
    if (
      !Buffer.isBuffer(pdf) ||
      pdf.length === 0 ||
      pdf.length > MAX_PDF_BYTES ||
      !pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))
    ) {
      throw new WhatsAppError("INVALID_PDF", "A generated PDF under 5 MB is required.");
    }

    const safeFilename = String(filename || "Invoice.pdf")
      .replace(/[^a-zA-Z0-9._-]/g, "-")
      .slice(0, 120);

    return enqueueSend(userId, async (entry) => {
      if (entry.status !== "connected" || !entry.socket) {
        throw new WhatsAppError(
          "AGENT_NOT_CONNECTED",
          "WhatsApp Agent is not connected. Open WhatsApp Agent and scan the QR code first."
        );
      }
      const sock = entry.socket;
      const jid = await resolveVerifiedJid(sock, normalized);
      await beforeSend();

      let response;
      try {
        response = await sock.sendMessage(jid, {
          document: pdf,
          mimetype: "application/pdf",
          fileName: safeFilename,
          caption: String(caption || "").trim(),
        });
      } catch {
        throw new WhatsAppError(
          "DELIVERY_UNCERTAIN",
          "WhatsApp Agent PDF send failed or timed out mid-flight. Check your WhatsApp chat before retrying.",
          true
        );
      }

      const rawMessageId = response?.key?.id;
      if (typeof rawMessageId !== "string" || !rawMessageId) {
        throw new WhatsAppError(
          "DELIVERY_UNCERTAIN",
          "WhatsApp returned no message ID for the invoice PDF. Check WhatsApp before retrying.",
          true
        );
      }

      return {
        simulated: false,
        messageId: `wa_agent:${rawMessageId}`,
        rawMessageId,
        recipient: normalized,
        sentAt: new Date(),
      };
    });
  }

  function listConnectedUserIds() {
    const ids = [];
    for (const [id, entry] of sessions.entries()) {
      if (entry.status === "connected" && entry.socket) {
        ids.push(id);
      }
    }
    return ids;
  }

  async function restoreSavedSessions() {
    if (!fs.existsSync(sessionsRoot)) return [];
    const restored = [];
    const entries = fs.readdirSync(sessionsRoot, { withFileTypes: true });
    for (const dirent of entries) {
      if (!dirent.isDirectory() || !OBJECT_ID_RE.test(dirent.name)) continue;
      if (!hasSavedCredentials(dirent.name)) continue;
      try {
        await connect(dirent.name);
        restored.push(dirent.name);
      } catch {
        // Keep server healthy if one saved session fails to restore
      }
    }
    return restored;
  }

  return {
    connect,
    disconnect,
    logout,
    getStatus,
    sendText,
    sendDocument,
    onReceipt,
    listConnectedUserIds,
    restoreSavedSessions,
    hasSavedCredentials,
  };
}

const defaultManager = createAgentSessionManager();

module.exports = {
  createAgentSessionManager,
  extractPhoneFromJid,
  mapReceiptStatus,
  ...defaultManager,
};
