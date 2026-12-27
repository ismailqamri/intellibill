# Procurement demand history API (Phase 1)

The complete module now extends this engine. See [API_GUIDE.md](API_GUIDE.md) and [SETUP_GUIDE.md](SETUP_GUIDE.md) for forecasts, supplier policies, recommendations and the dashboard. The Phase 1 service and contracts described below are preserved.

The Phase 1 demand-history service implements historical product-unit sales aggregation only. It does not forecast demand, recommend procurement, write business records, alter stock, create orders, run jobs or interact with WhatsApp. It adds no Mongoose schemas or indexes and uses no new dependencies. Existing Product, Invoice and User models are reused without changes.

## Ownership and authentication

Both endpoints use the existing JWT `protect` middleware. An additional isolated middleware validates the signed user ID, reads the persisted User record, and uses that record's ObjectId as the sole owner identity. "Verified" here means valid JWT + existing User, not legal-business verification. There is no separate business-owner model in the application.

Every requested Product must have `Product.user` exactly equal to this verified identity. Invoices must have `Invoice.user` exactly equal as well. Ownerless records and other businesses' invoices/products are never included, even if legacy list endpoints expose them. The WhatsApp owner environment mapping is not used. Caller-supplied owner/user IDs and unsupported filters are rejected. A mixed batch containing any unknown/unowned product fails with a generic 404; it does not reveal another owner's product metadata.

## Endpoints

Base: `/api/procurement`, mounted in the existing Express server.

- `GET /products/:productId/demand-history`
- `GET /demand-history?productIds=OBJECT_ID_1,OBJECT_ID_2`

Both accept `from=YYYY-MM-DD`, `to=YYYY-MM-DD` and optional `minObservedDays` (integer 1–366, default 14). Authentication is `Authorization: Bearer <existing IntelliBill JWT>`. Do not put tokens in query strings.

Example paths (replace PRODUCT_OBJECT_ID with an owned Product ObjectId):

```text
/api/procurement/products/PRODUCT_OBJECT_ID/demand-history?from=2026-10-01&to=2026-10-31
/api/procurement/demand-history?productIds=PRODUCT_OBJECT_ID_1,PRODUCT_OBJECT_ID_2&from=2026-10-01&to=2026-10-31&minObservedDays=7
```

No product-name lookup or name grouping exists. Names are returned as current display labels only.

## Dates and bounds

- Fixed business timezone: `Asia/Kolkata`, independent of the server's timezone.
- Dates use strict calendar validation; four-digit years from 1000 are supported.
- `to` defaults to yesterday in IST; `from` defaults to 29 dates before `to`: 30 inclusive completed dates by default.
- Explicit `from` or `to` may be supplied independently; reversed or impossible ranges fail.
- Maximum 366 inclusive dates and 20 distinct product IDs/request. Future dates fail.
- Explicit today is allowed, marked partial, and uses the request's current-time cutoff rather than the end of that day.
- MongoDB uses `[IST start of from, exclusive end of to)` and `$dateToString` in IST.
- `Invoice.invoiceDate` must actually be a BSON date. Missing/string/array/mistyped dates are excluded; `createdAt` is never substituted. Such records cannot be assigned to this date range, so there is no claim to count/audit all undated records in the account. `unassignableInvoiceDateAudit` explicitly reports that audit as not performed.

Database work is bounded by a 5-second aggregation budget, at most 20,000 matched source invoices and 100,000 relevant item lines. A limit-plus-one sentinel detects excess volume. Requests exceeding the limits return 422 and ask for a shorter range/fewer products; a truncated dataset is never returned as complete. Disk spilling is disabled. Existing indexes may limit performance; no index migrations are part of Phase 1.

Product lookups are bounded to requested IDs; User verification has a 3-second budget. The pipeline first filters owner/date/relevant product IDs, then projects relevant item fields, aggregates within MongoDB and returns only capped product/day results. It never fetches raw invoice lists into application memory. No global collection scan for missing-date audits is performed.

## Inclusion and data quality

- Sales quantity comes ONLY from `Invoice.items[].quantity`, keyed by `items[].product` ObjectId and `invoiceDate`.
- `status: CANCELLED` or any non-null `cancelledAt` excludes the invoice's quantities.
- PAID, PARTIAL and PENDING invoices are all included. There is no payment-status filter.
- Owned legacy invoices with missing/null status can contribute; missing status is flagged and counted. This does not assign ownership to legacy documents.
- Quantities must be numeric BSON values, finite, positive and within safe numeric bounds. Strings such as `"3"`, null/missing quantities, zero, negatives, NaN and infinity are excluded and counted. No silent string coercion is used for acceptance.
- Fractional quantities are preserved. There is no unit conversion because Product has no unit-of-measure field.
- Duplicate product lines within the same invoice are summed, not silently discarded. Their invoice count is flagged separately; they may represent legitimate repeats or bad source data.
- Unsafe daily or overall numeric sums are flagged and returned as unknown instead of credible totals.
- Gross recorded sales are returned. Returns, reserved stock, stockouts, business closures and lost demand are not inferred or netted in Phase 1.

Each requested product receives an entry for every requested calendar date:

| observation | quantitySold | Meaning |
|---|---|---|
| observed | Number | Valid recorded quantity on a completed day, with no invalid selected-product lines |
| missing | null | No usable quantity recorded; does NOT establish zero sales/demand |
| invalid | null | Only invalid quantities, or an unsafe sum |
| partial | Number | Sum of known valid lines with invalid source lines present, or current partial day |

Partial quantities can understate the full quantity. They are not counted as usable completed observed days. Cancelled-only dates remain missing while their exclusion counts are shown.

`summary.knownQuantitySold` means the sum of known valid quantities, not necessarily the full range's demand. It may be 0 for a wholly missing history: that means zero known units, not proof of zero demand. `quantityComplete` refers only to source-line/calendar coverage in this response; it is not a guarantee of correct underlying records or actual product availability.

The default 14-day threshold counts completed observed transaction dates, not the span between first and last sale. Below-threshold data is `INSUFFICIENT_HISTORY`; otherwise `OBSERVED_HISTORY_THRESHOLD_MET`. This is a configurable descriptive policy, not model evaluation or forecast readiness. Low-frequency products can have long calendar histories and still fall below it. `forecastReadiness` remains `NOT_EVALUATED`.

Missing dates are separately listed even when the observed-day threshold is met. Trading calendar, units and historical stock availability remain `NOT_RECORDED`. Existing invoice history is mutable, so this endpoint is a current read, not an immutable historical snapshot/backtest dataset.

## Counts and response shape

Response includes `range`, `source` and `products[]`.

- Global `source.matchedInvoiceCount` counts distinct owner/date-matching invoices containing any requested product, including cancelled candidates.
- Global `source.matchedItemCount` counts their requested-product lines, including cancelled candidates.
- Per-day/per-product `candidateInvoiceCount` includes cancelled candidates.
- `sourceInvoiceCount` excludes cancelled candidates but includes invoices with invalid lines.
- `excludedCancelledInvoiceCount`, `legacyStatusInvoiceCount`, `duplicateProductLineInvoiceCount`, `validItemCount`, and `invalidItemCount` are explicit.
- Valid/invalid item counts exclude cancelled candidates.
- Product invoice counts are not additive across products: the same invoice can contain multiple requested products.

Illustrative day (not a live database result):

```json
{
  "date": "2026-10-02",
  "quantitySold": null,
  "observation": "missing",
  "isPartialCalendarDay": false,
  "candidateInvoiceCount": 0,
  "sourceInvoiceCount": 0,
  "excludedCancelledInvoiceCount": 0,
  "legacyStatusInvoiceCount": 0,
  "duplicateProductLineInvoiceCount": 0,
  "validItemCount": 0,
  "invalidItemCount": 0
}
```

## Errors

- 400: invalid IDs/dates/query keys/thresholds/ranges.
- 401: missing/invalid JWT, malformed authenticated identity or deleted User.
- 404: at least one requested product is not owned/found.
- 422: source volume or aggregation resource budget exceeded; narrow request.
- 503: identity storage or history query unavailable. Raw database errors are not returned/logged.

Responses are not cached. No background jobs or external calls are introduced.

## Tests

Normal backend `npm test` already includes `tests/*.test.js`; no package script changes are required.

- `node --test tests/procurementDemandHistory.test.js`
- Targeted ESLint from backend using the already installed frontend binary:
  `../frontend/node_modules/.bin/eslint --config procurement/eslint.config.cjs procurement/*.js tests/procurementDemandHistory*.js --no-cache`
- Existing frontend TypeScript check: `./node_modules/.bin/tsc --noEmit --incremental false` from frontend. Phase 1 made no frontend source changes; the complete module adds the isolated procurement page and navigation entry.

The optional demand-history integration suite reads `PROCUREMENT_TEST_MONGODB_URI` and accepts only the loopback instance on port 27141 with database `intellibill_procurement_test`. Start a disposable mongod with its own temporary dbpath on that port. The suite never loads `.env`, drops only that dedicated test database, uses synthetic records and local HTTP, and makes no Meta requests. It verifies actual aggregation, all payment states, cancellation fields, numeric corruption, same-name products, cross-owner references, date boundaries, missing dates, JWT ownership and source caps, and confirms source invoices/stock are unchanged by history retrieval. Never point tests at application data.
