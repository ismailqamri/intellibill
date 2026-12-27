# IntelliBill Direct WhatsApp Agent (Zero API Cost)

This module provides a free, direct WhatsApp invoice PDF and payment reminder agent powered by your own linked WhatsApp account (`@whiskeysockets/baileys` WhatsApp Web Multi-Device protocol) with **₹0 Meta Cloud API fees**, plus a zero-setup `wa.me` click-to-chat fallback.

## How It Works

1. Open **WhatsApp Agent** (`/whatsapp-agent`) in IntelliBill.
2. Click **Connect WhatsApp (Free QR)**.
3. On your phone, open **WhatsApp → Linked Devices → Link a Device** and scan the QR code shown in IntelliBill.
4. Once connected, your local session credentials are persisted under `backend/uploads/whatsapp-agent-sessions/<userId>/` (gitignored so credentials are never committed).

## Capabilities

- **Direct GST Invoice PDF Delivery**: Generates the real A4 Indian GST Tax Invoice PDF server-side via the shared renderer (`invoicePdfService.js`) and sends it directly as a PDF document attachment to the buyer's WhatsApp with a formatted invoice summary caption.
- **Buyer Payment Reminders**: Sends personalized payment reminders (with overdue highlighting, pending balance, due date, and optional UPI ID) either one-by-one, via a **Dry-Run / Live Reminder Sweep**, or automatically on a weekly schedule.
- **Live Delivery & Read Receipts**: Listens to WhatsApp Web `messages.update` events to upgrade `WhatsAppInvoiceDelivery` and `WhatsAppReminder` audit records monotonically (`sent` → `delivered` → `read`) without needing paid webhooks.
- **Free Click-to-Chat Fallback (`wa.me`)**: Even when QR pairing is disconnected, every invoice and reminder offers a live message preview and an official `https://wa.me/...` link to open the pre-filled chat in WhatsApp Web or Desktop in one click.

## Safety & Anti-Spam Guardrails

- **Serialized Pacing**: Outgoing messages are queued per user with human-like spacing (3.5s–4.7s) to prevent bursts.
- **Recipient Verification**: Verifies the buyer's normalized Indian mobile number exists on WhatsApp (`onWhatsApp`) before dispatching.
- **Paid & Cancelled Protection**: Automatically skips paid (`balanceAmount <= 0` or `paymentStatus === "PAID"`) and cancelled invoices, re-checking immediately before send (`beforeSend`).
- **Weekly Deduplication**: Prevents sending duplicate weekly payment reminders for the same invoice within the same Monday–Sunday IST week.
- **Opt-Out & Consent Respect**: Always blocks opted-out customers; automated on-sale PDF sending and weekly autonomous sweeps require explicit opt-in consent.
- **Owner Isolation**: Every API endpoint is protected by JWT (`protect` + `requireWhatsAppUser`) and strictly scoped to the signed-in user's invoices and session directory.

## API Endpoints (`/api/whatsapp-agent`)

- `GET /status` — Live session status, QR DataURL (when pairing), linked phone, settings, and send counters.
- `POST /connect` — Start pairing / reconnect saved WhatsApp session.
- `POST /disconnect` — Close socket while keeping saved credentials on disk.
- `POST /logout` — Unlink device from WhatsApp and delete local session files.
- `PUT /settings` — Update business name, `agentAutoSendInvoices`, `agentWeeklyEnabled`, weekly schedule, and IST business hours.
- `GET /invoices` — List invoices with buyer numbers, eligibility, and latest agent delivery/reminder statuses.
- `GET /invoices/:invoiceId/preview?type=invoice|reminder` — Preview exact message text and `wa.me` fallback URL.
- `POST /invoices/:invoiceId/send-invoice` — Generate and send the GST Invoice PDF directly to the buyer (`{ allowResend?: boolean }`).
- `POST /invoices/:invoiceId/send-reminder` — Send a payment reminder directly to the buyer (`{ ignoreBusinessHours?: boolean }`).
- `POST /run-reminders` — Run a dry-run preview (`{ dryRun: true }`) or live batch reminder sweep (`{ dryRun: false }`).
- `GET /history` — Combined audit log of agent-sent invoice PDFs and payment reminders.

## Development & Production Deployment Notes

- **Local Development (`nodemon.json`)**: `backend/nodemon.json` ignores `uploads/` so Baileys session key writes (`creds.json`, pre-keys) never trigger a server restart loop.
- **Production Hosting**: Deploy `frontend/` on Vercel (set `NEXT_PUBLIC_API_URL` to your live backend URL) and run `backend/` on a persistent Node.js host (Render, Railway, Fly.io, or a VPS) connected to MongoDB Atlas so the WhatsApp WebSocket session stays online continuously.

