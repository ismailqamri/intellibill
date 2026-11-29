# IntelliBill WhatsApp payment reminders

## Safety and current verification

The integration defaults to `dry-run`, sending disabled, scheduler disabled. No real customer messages or Meta requests were made during implementation. Mock API responses in tests are labelled fixtures, never records of live delivery. No access token or existing environment file was changed.

Meta error 131031 means the business account is locked. The application records this as a failed attempt and does not attempt to work around it. Resolve account restrictions through Meta's existing account/support process. This module does not register, migrate or change any WhatsApp number, create portfolios, or require a second personal number.

## What was reused

`Invoice.balanceAmount` is the outstanding source of truth; existing payment controllers recalculate it and `paymentStatus`. Payments remain embedded in invoices, with existing Ledger records. Reminders never change invoice totals, payments or ledger entries. The destination comes ONLY from `Customer.whatsappNumber`, not from a fallback phone number or request-supplied recipient. Existing invoice/customer systems are reused.

Previously invoices had no ownership metadata. New sales POSTs now require the existing JWT middleware and store `Invoice.user` from the verified token; a request body cannot choose the owner. New schema metadata also supports `status: ISSUED | CANCELLED` and `cancelledAt`; this change does not introduce a cancellation accounting workflow. Reminder queries strictly require invoice ownership and reject cancelled records. Walk-in invoices without linked customers cannot receive reminders.

Historical invoices without `user` remain untouched and are excluded from reminders. There is deliberately no automatic claim/migration endpoint. An administrator must establish ownership from trusted evidence and perform a separately reviewed migration before historical invoices become eligible. Never assign all legacy records to the first login.

The surrounding legacy application's global customers/settings and unprotected invoice read/edit/payment/return endpoints are NOT comprehensively repaired by this module. Existing audit findings remain relevant before any public production deployment. The new reminder routes enforce their own ownership boundary. Business name/schedule are stored per owner rather than borrowing global company settings; enter the correct name in the reminder page.

## Files and dependencies

New backend files:
- `config/whatsapp.js`, `utils/whatsapp.js`
- `models/WhatsAppSettings.js`, `WhatsAppContact.js`, `WhatsAppReminder.js`, `WhatsAppWebhookEvent.js`
- `services/whatsappService.js`, `whatsappReminderService.js`, `whatsappWebhookService.js`, `whatsappScheduler.js`
- `middleware/whatsappMiddleware.js`, `controllers/whatsappController.js`, `routes/whatsappRoutes.js`
- `tests/whatsapp.test.js`, `tests/whatsapp.integration.test.js`
- `whatsapp.env.example`, this runbook

Modified backend files: `server.js`, `models/Invoice.js`, `controllers/invoiceController.js`, `routes/invoiceRoutes.js`, `package.json`.

New frontend files: `src/app/whatsapp/page.tsx`, `src/app/whatsapp/whatsapp.module.css`. Modified frontend file: `src/components/AppShell.tsx` (one navigation entry).

No dependency was added. The transport uses native Node `fetch` and `AbortSignal.timeout`; use Node 20+ (the existing stack may have higher requirements). No existing purchase/OCR changes were rewritten.

## Environment configuration

Use `whatsapp.env.example` as the reference. Secrets stay in backend environment variables; none belong in `NEXT_PUBLIC_*` variables or frontend state. Restart the backend after environment changes.

Required for enabled test/production transport:
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_BUSINESS_ACCOUNT_ID`
- `WHATSAPP_API_VERSION` (explicit supported `vNN.N`, no hardcoded version)
- `WHATSAPP_VERIFY_TOKEN` (your own webhook verification string)
- `WHATSAPP_APP_SECRET` (Meta App Secret, distinct from the access/verify tokens)
- `WHATSAPP_OWNER_ID` (existing IntelliBill User ObjectId assigned to this Meta account)
- `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`

Controls:
- `WHATSAPP_MODE=dry-run|test|production`; default `dry-run`; invalid values disable sending.
- `WHATSAPP_SENDING_ENABLED=true` is additionally required for real test/production message requests.
- `WHATSAPP_TEST_RECIPIENTS=919XXXXXXXXX,...` is mandatory in test mode. Each recipient must also be allowed by Meta's test account. No automatic override or fallback is used.
- `WHATSAPP_SCHEDULER_ENABLED=true` enables weekly dispatch processing. Default false.

This deployment maps one server-configured Meta account to one IntelliBill owner. It is not a multi-WABA credentials platform. Other logins can use dry-run on their own invoices, but cannot send using the configured owner's credentials.

## Modes

| Mode | Meta HTTP | Requirements | History |
|---|---|---|---|
| dry-run | None, including connection check | Owned invoice, valid WhatsApp number, explicit consent, business name/hours | `queued / simulated`, no message ID |
| test | Real Cloud API test transport | Complete config, sending flag, assigned owner, test allowlist, Meta permits test messaging | API acceptance then signed delivery events |
| production | Real Cloud API production transport | Complete config, sending flag, assigned owner, Meta production eligibility, approved template and consent | API acceptance then signed delivery events |

A Meta test request is still a real message to the permitted recipient. Switching modes does not unlock Meta. The application never claims live delivery simply because configuration is present or the request returned 200.

## Template

Create or use an approved utility template in the existing WhatsApp account, with a positional BODY and exactly these variables:

1. Customer name
2. Business name
3. Invoice number
4. Amount text (`INR 123.45`)
5. Due date text (`Not specified` when absent)

Suggested body:

> Hello {{1}}, this is a friendly reminder from {{2}}. Your invoice {{3}} has an outstanding balance of {{4}}. Due date: {{5}}. Please arrange payment at your convenience. Thank you. Reply STOP to opt out.

Use BODY only, optionally a fixed FOOTER; header/buttons/named parameters are not supported by this sender. Configure the approved name and exact language. Template approval and availability are Meta-controlled. The module does not create templates or use a free-form workaround. `hello_world` is not a compatible payment reminder template.

## Frontend use

Open **WhatsApp Reminders** in the sidebar (`/whatsapp`).

1. Save the business name and weekly/business-hour settings. Timezone is India Standard Time (`Asia/Kolkata`); business hours must start and end the same day.
2. Create a signed-in sales invoice with a linked customer. Confirm that the customer master has a valid WhatsApp mobile number.
3. Record consent ONLY after the customer has explicitly agreed. Enter source/date evidence and check the acknowledgement. Entering a phone number alone is not consent.
4. Use **Record dry run**. This records a simulation, not a sent/delivered message.
5. Review history and the reason for blocked attempts. Use Refresh to reload delivery status; there is no automatic polling.
6. Test/production send buttons require server enablement and show a real-message confirmation.
7. **Check Meta configuration (no message)** performs read-only phone/WABA/template checks only in test/production mode, for the assigned owner. It does not verify successful delivery or unlock the account. No such check was made during development.

Number normalization accepts Indian mobile formats such as `9876543210`, `09876543210`, `+91 98765 43210`; non-Indian/invalid numbers are rejected. Consent is tied to the normalized number: changing it requires fresh consent. Recorded opt-outs and signed inbound STOP/UNSUBSCRIBE/OPT OUT messages revoke consent. A delayed STOP older than a newer consent does not revoke that newer consent.

## API

All application paths below are under `/api/whatsapp`, use existing JWT `protect`, verify that the user still exists, and initialize unique indexes before allowing dispatch:

| Method | Path | Purpose |
|---|---|---|
| GET | `/status` | Sanitized local config and last read-only connection check |
| POST | `/connection-check` | Explicit read-only Meta phone/template validation; rate limited |
| GET / PUT | `/settings` | Owner-scoped weekly settings |
| GET | `/invoices?page=1` | Owner-scoped outstanding list, 50/page |
| GET | `/history?page=1&invoiceId=...` | Owner-scoped attempt history, 50/page |
| PUT | `/customers/:customerId/consent` | Record consent/opt-out for customer linked to an owned invoice |
| POST | `/invoices/:invoiceId/remind` | Manual attempt; target/amount/template cannot be supplied by caller |

Webhook exceptions are intentional: Meta cannot supply an IntelliBill JWT.
- `GET /api/whatsapp/webhook`: verify `hub.mode`, `hub.verify_token`, return text challenge.
- `POST /api/whatsapp/webhook`: verify `X-Hub-Signature-256` with App Secret and exact raw body before parsing. Reject invalid signatures. Filter WABA and sending phone ID.

Multer/global JSON parsing is not used for the webhook. The raw route is mounted before `express.json()`.

## History, duplicate prevention and delivery

`WhatsAppReminder` stores owner/customer/invoice refs, destination, template values, balance/due/business snapshots, source/mode, Meta message ID, timestamps, status/outcome, sanitized errors. It never stores access tokens. `WhatsAppContact` stores consent metadata, not a duplicate customer master. `WhatsAppSettings` stores per-owner schedule/business name. `WhatsAppWebhookEvent` is a durable, deduplicated status inbox, not a copy of full inbound conversation bodies.

One unique reservation per owner + invoice + mode + IST Monday-start week applies across manual and weekly sends. Failed/uncertain live attempts also retain their reservation; there is no automatic retry button. Dry-run reservations do not block test/production. Manual duplicate requests are logged as skipped attempts. Repeated scheduler ticks skip existing reservations; repeated ineligible weekly attempts are collapsed by reason/week. Invalid IDs and unauthorized requests do not create logs disclosing another owner's invoice.

Database indexes are initialized before dispatch. API acceptance records `outcome=accepted` but keeps status `queued` until a signed `sent`, `delivered`, `read`, or `failed` webhook arrives. Status updates are monotonic (late sent/failed cannot downgrade delivered/read). Duplicate events are safe. Callback correlation supports webhooks arriving before the API response/message ID is persisted. Unmatched status events stay in the inbox for later reconciliation.

Timeouts, unreadable responses, and uncertain local persistence use `queued / uncertain`, not a made-up failed/delivered result. A crash after reservation may leave a queued record. Such records are deliberately NOT automatically resent; inspect Meta/webhook history before a separately reviewed recovery operation. There is no exactly-once external HTTP guarantee across a crash, payment, cancellation or opt-out occurring after dispatch begins. The latest invoice/consent/settings are checked again immediately before dispatch; an in-flight WhatsApp request cannot be recalled.

## Scheduler operations

The existing backend starts a one-minute timer after MongoDB connects and reminder indexes initialize. It processes only if the global scheduler flag and owner's weekly flag are true. The timer is unreferenced, does not dispatch on startup, avoids overlapping work in one process, closes cursors, and catches errors per invoice/tick.

It sends on the configured weekday at/after the configured reminder time and within business hours. Same-day catch-up is allowed; it does not send on a different day after downtime. It checks current unpaid invoices, ownership, consent, cancellation, number, current balance and duplicate reservations. At most 20 newly recorded attempts are processed per tick. Manual sends are limited to 5 requests/minute per owner; settings/consent changes and connection checks have separate limits.

Use one scheduler-enabled backend process for this academic deployment. Database unique keys prevent duplicate invoice dispatch across processes, but HTTP rate buckets are process-local; larger multi-replica production deployments need shared rate limiting and a dedicated worker/queue. The backend must be running during the configured window. Scheduling is not an operating-system task or an app automation.

## Meta configuration still required

1. Resolve the existing account restriction through Meta; do not migrate the personal number or create another portfolio as a workaround.
2. Configure credentials and supported API version on the backend only.
3. Make the five-parameter utility template available/approved in the existing WABA.
4. In test mode, maintain both Meta's verified test-recipient list and the local allowlist.
5. Expose the backend webhook through valid public HTTPS when ready; set its callback URL and verify token in the existing Meta app.
6. Subscribe to the `messages` webhook field and ensure the app is subscribed to the correct WABA.
7. Confirm signed sent/delivered/read/failed events using permitted test messaging before treating delivery as verified.
8. Enable production only after Meta permits it and after addressing the surrounding application's existing security/data-integrity audit findings.

Official references:
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in

## Verification commands

- Backend `npm test`: original OCR tests plus new reminder unit tests; isolated MongoDB integration suite skips unless explicitly enabled.
- Frontend `npm test`.
- Frontend `./node_modules/.bin/tsc --noEmit --incremental false`.
- Frontend `./node_modules/.bin/eslint src/app/whatsapp/page.tsx src/components/AppShell.tsx --no-cache`.

The integration suite accepts ONLY `WHATSAPP_TEST_MONGODB_URI=mongodb://127.0.0.1:27139/intellibill_whatsapp_test`. Start a disposable mongod on that exact dedicated port with its own temporary dbpath. It drops ONLY that dedicated test database and never loads `.env`. The test transport is injected and never calls Meta. Do not point it at the application database. It validates actual Mongoose persistence and unique indexes in addition to unit-level mocks.

## Separate invoice document delivery

Invoice PDFs are handled by the separate module documented in `WHATSAPP_INVOICE_DELIVERY_SETUP.md`, with its own consent, queue/history, mode and enable flag. Reminder code and reminder settings are unchanged. To track both modules through Meta's single callback, use the combined signed endpoint `/api/whatsapp-invoice-delivery/webhook`; it forwards reminder events to the original reminder handler. The original webhook endpoint remains available.
