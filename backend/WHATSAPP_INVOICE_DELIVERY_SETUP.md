# WhatsApp Invoice Delivery

This is a separate module from WhatsApp Payment Reminders. Reminder service, scheduler, models, consent, routes and dashboard code remain unchanged. Invoice delivery has its own queue/history, consent, media transport, worker, webhook inbox and mode/enable flags. No real messages or Meta API requests were sent during development.

## Existing invoice/PDF system reused

New sales already have an authenticated owner. Once invoice saving, stock/ledger operations and invoice-number updates succeed, the existing invoice controller adds an automatic delivery attempt. Queue errors do not turn the saved sale into an HTTP failure. Generation and sending run in a separate durable queue, up to ten jobs per 15-second tick while the backend is running. A pending job is claimed atomically before work; claimed jobs are never automatically resent after a crash.

The browser's existing GST renderer was extracted into `frontend/src/lib/invoicePdfRenderer.mjs`. `invoicePdf.ts` remains the typed browser interface and retains its popup/open behavior. Both browser printing and the backend now use this same renderer. Its output was compared with the original implementation and is identical after normalizing generated PDF IDs/dates. Existing layout and calculation limitations from the earlier audit were not redesigned in this task.

The backend generates the actual PDF from the saved owner-scoped invoice, populated customer and existing company settings. It does not accept a client-supplied PDF, URL, amount or recipient. The generated PDF and SHA-256 hash are stored in the private delivery document, with a 5 MB application limit to stay comfortably below MongoDB's document limit. This is an application limit, not Meta's document-size limit. PDF bytes are excluded from ordinary queries and available only through authenticated, owner-scoped download. Nothing is put in public `/uploads`.

Deployment must include `frontend/src/lib/invoicePdfRenderer.mjs` and the frontend's installed production `jspdf` dependency, in addition to the backend. Install the existing dependencies in both applications. No new dependency was added. Deploying only the backend directory will not provide the shared renderer.

## Consent and eligibility

Invoice PDF consent is separate from payment-reminder consent. A reminder opt-in is never assumed to authorize sending invoice documents. Invoice-delivery consent is stored per owner/customer and tied to the normalized WhatsApp number. Record explicit customer agreement and its source/date through the invoice details page. Changing the number requires new consent.

A linked customer and valid Indian WhatsApp mobile number are required. Cancelled invoices and opt-outs are blocked. Paid invoices ARE eligible: this module delivers the invoice, not a payment demand. Legacy invoices without an owner and walk-in invoices without a linked customer are excluded. No ownership migration is performed.

The first invoice for a customer may be skipped because invoice consent has not yet been recorded. Record consent on that invoice's details page and use the manual action for it; future eligible invoices queue automatically. Consent is checked again at dispatch and immediately after media upload, before the customer message POST. Invoice/customer changes during PDF generation block delivery. A request already in flight cannot be recalled if payment, cancellation or opt-out occurs afterward.

## Safe modes

Use `whatsapp-invoice-delivery.env.example` as reference. Existing `.env` files and credentials were not changed.

- `WHATSAPP_INVOICE_MODE=dry-run` by default. Generates/stores the actual PDF but performs NO Meta media upload or message request. Outcome is `simulated`, status stays `queued`, and no Meta IDs are invented.
- `WHATSAPP_INVOICE_MODE=test` uses real Cloud API test messaging ONLY when `WHATSAPP_INVOICE_SENDING_ENABLED=true`, required configuration is present, the login owns the configured Meta account, and the number is in the existing server test allowlist and Meta's test recipient list.
- `WHATSAPP_INVOICE_MODE=production` also requires its explicit sending flag and Meta production eligibility.
- Reminder production settings cannot enable invoice sending.

Shared server-only variables: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_API_VERSION`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_OWNER_ID`, and in test mode `WHATSAPP_TEST_RECIPIENTS`.

Invoice-specific variables: `WHATSAPP_INVOICE_MODE`, `WHATSAPP_INVOICE_SENDING_ENABLED`, `WHATSAPP_INVOICE_TEMPLATE_NAME`, `WHATSAPP_INVOICE_TEMPLATE_LANGUAGE`.

No credentials are exposed to the frontend or stored in delivery history. The existing Meta account restriction is not bypassed. Error 131031 is recorded as failure. No number migration, portfolio creation or account changes are made by this module.

## Meta document attachment/template

When live sending is explicitly enabled:

1. Upload the generated bytes to `POST /PHONE_NUMBER_ID/media` using multipart form data, `application/pdf` and `messaging_product=whatsapp`.
2. Use the returned media ID in an approved template's DOCUMENT header parameter, including the PDF filename.
3. Send via `POST /PHONE_NUMBER_ID/messages`, with four positional BODY parameters in this order: customer name, business name, invoice number, grand total formatted as `INR 123.45`.

This sends an actual document attachment, not a PDF hyperlink. Use a separate approved utility template (default name `intellibill_invoice_delivery`) with a DOCUMENT header and those four body parameters. The reminder text-only template and `hello_world` are not compatible. Suggested body:

> Hello {{1}}, your GST invoice from {{2}}, number {{3}}, totaling {{4}}, is attached. Thank you. Reply STOP to opt out.

The template's media-header sample/approval is configured in Meta. Approval, account access and actual delivery have not been verified live. Meta enforces template availability/parameter compatibility. There is no free-form-message fallback intended to bypass the business-initiated template rules.

An upload failure prevents the message POST. Network ambiguity after a message request becomes `queued / uncertain`, with no automatic resend. Meta acceptance becomes `queued / accepted`; signed webhooks establish `sent`, `delivered`, `read` or `failed`.

## Shared webhook without changing reminder code

Configure Meta's callback as:

`https://YOUR-BACKEND/api/whatsapp-invoice-delivery/webhook`

Use the existing verify token and Meta App Secret. This new callback verifies exact raw-body HMAC-SHA256 signatures and WABA/phone IDs, processes invoice events, then forwards remaining events and inbound messages to the existing unchanged reminder webhook service. Subscribe to the same `messages` field/WABA as before. A single combined payload can update both modules. The old `/api/whatsapp/webhook` route remains unchanged; pointing Meta only at that old endpoint will not process invoice-delivery statuses.

Invoice requests use `biz_opaque_callback_data=invoice:DELIVERY_ID`, distinguishing them from reminder callbacks. A durable unique event inbox handles duplicates and out-of-order status updates. A late sent/failed event cannot downgrade delivered/read. Callback correlation handles status events arriving before the message ID response is stored. Signed STOP/UNSUBSCRIBE/OPT OUT messages revoke invoice consent as well as being forwarded to the original reminder opt-out handler. An older delayed opt-out does not override newer recorded consent.

## Manual invoice details UI

The new owner-scoped page is `/invoices/INVOICE_ID`.

- A successful sale provides a link to the saved invoice/delivery page.
- Invoice numbers in the sales report also link there; foreign/legacy invoice records are rejected by the details API.
- View saved line items, totals, payment state, and the GST PDF using the shared renderer.
- Record invoice-specific consent or opt-out.
- Use **Send via WhatsApp** (labelled dry run by default).
- View queued/accepted/sent/delivered/read/failed history and sanitized errors.
- Download the actual privately stored generated PDF for an attempt.
- Pending jobs refresh automatically; other statuses can be refreshed manually.

## API

Application base: `/api/whatsapp-invoice-delivery`. All application routes use JWT, verify the user still exists, and enforce invoice ownership.

| Method | Path | Purpose |
|---|---|---|
| GET | `/invoices/:invoiceId` | Saved invoice, company settings, consent, delivery mode/history |
| POST | `/invoices/:invoiceId/send` | Queue manual document delivery; 5/minute/owner |
| PUT | `/invoices/:invoiceId/consent` | Record invoice-specific consent/opt-out |
| GET | `/invoices/:invoiceId/deliveries/:deliveryId/pdf` | Private PDF download |
| GET | `/webhook` | Meta verify-token challenge; no JWT |
| POST | `/webhook` | Signature-authenticated combined Meta callback; no JWT |

Automatic and manual requests share one database-unique reservation per owner + invoice + mode. Dry runs do not block later test/production delivery. Skipped eligibility checks do not reserve a send. Once an eligible attempt is reserved, failures/timeouts also retain the reservation. There is no resend override endpoint; reconcile with Meta before separately reviewed recovery. This prioritizes avoiding accidental duplicate documents over automatic retries. Editing or paying an invoice does not silently create a second delivery in the same mode.

This is a single configured Meta account/owner deployment, consistent with the reminder module. HTTP rate buckets are process-local; larger multi-replica production deployments need shared rate limiting. Unique dispatch claims are database-backed. Private PDF retention currently follows database retention/backups; there is no automatic document deletion job.

## Verification

- Backend normal `npm test` includes the new invoice-delivery unit tests and all existing reminder/OCR tests.
- Frontend `npm test` includes the shared-PDF parity test and existing invoice math tests.
- Frontend TypeScript and targeted ESLint checks cover the new page, browser wrapper and renderer.
- Dedicated MongoDB/HTTP integration accepts ONLY `WHATSAPP_INVOICE_TEST_MONGODB_URI=mongodb://127.0.0.1:27140/intellibill_invoice_delivery_test`. It never loads `.env`, uses a disposable database on a separate port, and drops only that dedicated test database. Never point it at application data.
- Integration exercises a real saved/paid sale, automatic queue creation, real PDF generation, private download, owner isolation, concurrent duplicate claims, opt-out, signed combined webhook delivery updates for BOTH modules, and duplicate events.
- All Meta success/failure/timeout payloads are labelled mocks or signed local fixtures. No live Meta calls are used in tests.

Official references:
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
