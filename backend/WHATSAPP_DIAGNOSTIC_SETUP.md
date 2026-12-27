# Read-only WhatsApp Phone Number diagnostic

This diagnostic is separate from payment reminders and invoice delivery. It imports no messaging services, queue dispatchers or schedulers. It does not write MongoDB records, change environment settings, enable sending, register/migrate a number, upload media or send messages.

## Run from the backend

```sh
node scripts/checkWhatsAppConnection.js
```

The CLI quietly parses `backend/.env`; existing process environment values take precedence. It reads `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. Optional `WHATSAPP_API_VERSION` overrides the documented default `v27.0`. Never put tokens on the command line, paste them into chat, or place them in `NEXT_PUBLIC_*` variables. Configure them privately in backend environment settings.

The CLI does not start the Express server, connect to MongoDB, or start either WhatsApp worker. It outputs only a sanitized diagnostic result. Missing configuration exits with code 1 and makes no request. A successful lookup exits 0; invalid/denied/unverified results exit 1.

## Web UI

Open **WhatsApp Diagnostic** in the sidebar (`/whatsapp-diagnostic`) and select **Run read-only diagnostic**. No request is made on page load. The browser calls `POST /api/whatsapp-diagnostic/phone-number`, which performs the authenticated Meta GET on the server. The token is never returned to the browser.

The web endpoint requires the existing JWT, a still-existing user, and an exact match to the server's existing `WHATSAPP_OWNER_ID` account mapping. It permits two checks/minute/owner and disables response caching. It does not initialize reminder/delivery collections or indexes. The CLI can be used without the owner mapping, JWT or MongoDB because it is a local backend administration command.

Unlike the older reminder phone/template configuration check, this standalone diagnostic works while both modules remain in dry-run and does not require a WABA ID, templates, App Secret, webhook settings, sending permission flags or scheduling. Existing module code and functionality remain unchanged.

## Meta request

One request, with no automatic retries or redirects:

`GET https://graph.facebook.com/API_VERSION/PHONE_NUMBER_ID?fields=id,display_phone_number,verified_name`

Authentication uses the HTTP `Authorization: Bearer ...` header. The token is not placed in the URL. The request has a 10-second timeout. There is no `/messages`, `/media`, registration or scheduling request.

Only these result fields are returned: check timestamp, whether a request was attempted, authentication/access result, configured/returned phone ID, display phone number, verified name, API version, HTTP status, sanitized error code/subcode/message, and a scope note. Extra provider fields and exception objects are never returned or logged. Token echoes (including URL/base64 forms), Bearer values, common access-token text and control characters are scrubbed from returned strings.

## Interpretation

- `authentication: succeeded`, `phoneAccessible: true`: Meta returned the requested phone object for this credential. The credential worked for this GET at that time. This does not prove expiry duration, message-sending authorization, template approval, business verification or delivery.
- `authentication: failed`: OAuth error 190 or HTTP 401 was returned. Read the sanitized Meta message/subcode for expiry/invalidity details.
- `authentication: unverified`, `phoneAccessible: false`: Meta rejected access for another reason, such as permission, missing/wrong object, or account restriction. A single denied phone lookup does not independently prove whether the token itself is valid.
- `authentication: unverified`, `phoneAccessible: null`: configuration missing/invalid, network timeout, unreadable response, or unexpected response. No validity claim is made.

Meta's `display_phone_number` and `verified_name` are shown separately when returned. No additional phone/business verification is inferred merely from the presence of a display number.

## Verification

`node --test tests/whatsappDiagnostic.test.js` covers successful mocked GETs, missing/invalid configuration, OAuth/permission/account-lock errors, timeout/response failures, token redaction, dry-run independence, JWT/owner checks and rate limiting. Meta responses used in tests are explicit fixtures, not live results. `npm test` includes these and existing module tests. Frontend TypeScript and targeted ESLint verify the separate diagnostic page.

Actual run during implementation returned CONFIGURATION_MISSING. No Meta request was made. Authentication: unverified. Phone access: unverified. WHATSAPP_PHONE_NUMBER_ID is missing. WHATSAPP_ACCESS_TOKEN is missing. Configure any missing values privately and rerun; no sending/scheduling enable flags need to change.

Official Phone Number Details reference:
https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/whatsapp-business-account-phone-number-api#get-version-phone-number-id
