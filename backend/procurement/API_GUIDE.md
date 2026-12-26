# IntelliBill Predictive Procurement API

Base URL: `/api/procurement`. All endpoints require the existing IntelliBill JWT in `Authorization: Bearer <JWT>` and a persisted User. Owner identity comes exclusively from that verified user, never from a query/body. Exact `Product.user`, `Invoice.user`, `Supplier.user` and new-record `user` ownership applies. Ownerless legacy records are excluded. IntelliBill has no separate business membership/verification model; ownership means the authenticated persisted User, not legal business verification.

Existing Phase 1 history endpoints retain their response contracts. New endpoints return `{success:true,data:...}`. Errors return `{success:false,code,message}` with sanitized messages, never database exception details. Responses use `Cache-Control: no-store`.

## Endpoints

| Method | Path | Inputs / result |
|---|---|---|
| GET | `/products/:productId/demand-history` | Existing history; `from`, `to`, `minObservedDays` |
| GET | `/demand-history` | Existing history; comma-separated `productIds`, date range, optional threshold |
| GET | `/catalog` | `kind=products` or `kind=suppliers`, pagination. Exact-owned products or exact-owned active suppliers only |
| GET | `/forecasts` | Paginated saved runs; omits history snapshots and detailed evaluation windows |
| POST | `/forecasts/generate` | Generate and persist a statistical forecast run |
| GET | `/forecasts/:id` | Full owned snapshot, source counts, history, weekly groups, forecasts and evaluation windows |
| POST | `/forecasts/backtest` | Same generation inputs; persists/reuses the run and returns rolling-origin evaluation results |
| GET | `/supplier-policies` | Paginated owned supplier-product policies, including inactive policies |
| POST | `/supplier-policies` | Create an owned supplier-product relationship |
| PUT | `/supplier-policies/:id` | Replace configurable values; same product/supplier IDs required |
| DELETE | `/supplier-policies/:id` | Soft deactivate and clear preferred flag; saved snapshots remain intact |
| GET | `/recommendations` | Paginated owned recommendations; omits audit/policy snapshot and daily forecast points |
| POST | `/recommendations/generate` | `forecastRunId`, `reviewPeriodDays` |
| GET | `/recommendations/:id` | Full calculation, policy snapshot, stock timestamp, audit and revision |
| PATCH | `/recommendations/:id/status` | `status`, `revision`; compare-and-update transition |

Lists accept `page` (1–10000) and `limit` (1–50, default 20). Result: `{items,page,limit,hasMore}`. Stable descending creation/ID ordering. No total-count scan. Unsupported fields, including ownership overrides, are rejected.

## Generate forecasts

Illustrative request shape; replace placeholders with owned ObjectIds. These examples are not live business data.

```json
{
  "productIds": ["<owned Product ObjectId>"],
  "from": "2026-10-01",
  "to": "2026-11-29",
  "horizon": 7,
  "generationKey": "<new UUID per intended run>"
}
```

`horizon`: numeric 7, 14 or 30. `productIds`: 1–20 distinct ObjectIds. Dates: real YYYY-MM-DD dates, maximum 366 inclusive days; completed dates only. `to` defaults to yesterday IST; `from` defaults to 29 days earlier. The UI defaults to 90 historical dates to allow evaluation. Forecasts start on the day following `to`. A historical cutoff produces a retrospective run, not a current actionable procurement estimate.

`generationKey`: 8–80 letters/digits/hyphens. Retry an uncertain request with the **same key and inputs** to retrieve its existing snapshot. Reusing the key with different inputs returns 409. A unique owner/key index protects concurrent retries. Run results are snapshots; changing source invoices later does not rewrite saved runs.

Each result includes product ID/name, status, horizon, start/end, nonnegative daily predictions, total demand, method, training observation count, explanation, data-quality flags, limitations, weekly history and rolling evaluation. `INSUFFICIENT_DATA` returns no daily predictions and `totalDemand:null`.

Methods: 14–20 recent consecutive observations → SMA over latest 14; 21–27 → WMA over latest 21 with increasing weights 1–21; 28 or more → matching-weekday means over latest 28–56 dates. Missing, invalid and partial dates break the recent training sequence. At least 14 consecutive completed observations ending at the cutoff are required. No missing-day imputation occurs.

Backtesting uses the selected method at rolling earlier origins, only preceding training observations, and complete actual evaluation intervals of the requested horizon. At most 12 overlapping eligible origins. Output includes windows, sample count, actual/predicted sums, daily-unit MAE and WAPE only with a positive actual denominator. Repeated dates are counted per origin and are not independent samples. Fewer than three windows is `INSUFFICIENT_EVALUATION`; an available MAE is still descriptive, not validated reliability. No accuracy score or confidence interval is claimed.

## Supplier policy

```json
{
  "product": "<owned Product ObjectId>",
  "supplier": "<owned Supplier ObjectId>",
  "leadTimeDays": 7,
  "moq": 1,
  "packSize": 1,
  "safetyStock": 0,
  "preferred": true,
  "active": true
}
```

Lead time is an integer 0–60 days. MOQ and safety stock are finite numbers 0–1,000,000,000. Pack size is 0.000001–1,000,000,000, up to six decimal places. Boolean fields must be actual booleans. Relationships are immutable; create another policy for a different supplier/product pair. One relationship per owner/product/supplier; at most one active preferred policy per owner/product. Deactivate/unprefer the old preferred policy before choosing another. Active policies require an active owned supplier.

Credit days and Product.supplier text are never used as lead time or supplier identity.

## Generate recommendations

```json
{ "forecastRunId": "<owned saved ForecastRun ObjectId>", "reviewPeriodDays": 7 }
```

Review period: integer 1–30. The run must end yesterday IST. Target-demand period is configured lead time plus review period (1–90 days); it is calculated from the saved history and can differ from the chart's 7/14/30-day horizon. A unique preferred active owned supplier is selected; a sole active owned supplier policy is also acceptable. No eligible policy or multiple nonpreferred candidates blocks the calculation.

Formula: `target = lead-and-review forecast + safetyStock`; `inventoryPositionEstimate = recorded on-hand`; `raw = max(0,target − estimate)`; positive gaps apply MOQ, then round up to pack multiples. No gap means zero order, regardless of MOQ. Inbound and commitments remain explicitly unknown/null and are omitted; historical/unpaid purchases are never inbound. Reliable supplier cost is absent, so cost is null with an explanation.

Outputs include inputs, stock snapshot, policy snapshot, target-period forecast, inventory assumptions, raw/MOQ/pack adjustments, final quantity, coverage/priority, timestamp and Draft status. Incomplete policies/history or invalid stock produce a BLOCKED calculation with null purchase quantity, never a fabricated quantity.

Each owner/run/product has one recommendation. Retrying preserves existing snapshots/status; a run atomically claims its review period, so conflicting concurrent periods return 409. Generate a **new forecast run** to recalculate changed stock or policies. Batches are per-product idempotent, not transactional; a storage interruption may leave a partial batch and retry completes missing products. More than 200 active policies for the requested products returns 422; narrow the batch.

## Review workflow

```json
{ "status": "Reviewed", "revision": 0 }
```

Then `Approved` with revision 1, or reject. Allowed transitions: Draft → Reviewed/Rejected; Reviewed → Approved/Rejected. Approved and Rejected are terminal. Revision mismatch returns 409. Every successful transition adds actor/time/status to the audit. Blocked recommendations cannot be approved. Approval also requires a current-date run, unchanged recorded stock, unchanged active policy calculation inputs, an owned product and an active owned supplier. These checks are observations, not an inventory reservation; recheck before purchasing. Approval never writes stock, creates orders, purchases, bills or messages.

## Errors and limits

400 invalid IDs, dates, numbers, pagination, unknown keys; 401 missing/invalid JWT or deleted User; 404 generic missing/unowned records; 409 duplicate policy, preferred conflict, key reuse, stale inputs or invalid transitions; 422 source/query/policy limits; 429 overlapping writes for one owner or 50 concurrent module writes in one process; 503 storage unavailable. The write gate is per-process; database unique indexes and atomic revisions supply cross-process integrity.

Phase 1 retains its 20,000-invoice, 100,000-relevant-item, 5-second bounded aggregation with no disk spilling and no raw invoice loads into application memory. Per-query lookup/list budgets are 5 seconds. Procurement never invokes public invoice/report APIs, WhatsApp, external ML, scheduling or stock writers.


## Purchasing-assistant audit update

Newly generated recommendation calculations use `calculationVersion: purchase-assistant-2` and additionally include:

- `demandOutlook[]`: separate 7-, 14- and 30-day totals, dates, method and sufficient/insufficient status, derived from the same saved actual history. These remain available when history is usable but a missing supplier policy blocks purchasing.
- `stockCoverage`: status `ESTIMATED`, `AT_LEAST` or `UNAVAILABLE`; days, evaluated horizon, first shortage day and explanation. Coverage follows cumulative daily demand over at least 30 days or the longer lead-plus-review horizon. Fractional coverage assumes uniform consumption within the first shortage day. No shortage within that horizon means a finite lower bound, not infinite coverage.
- `reliability`: evaluation status, training observations, target-period evaluation windows/samples, daily-unit MAE, flags and explanation. Backtesting now evaluates the actual purchasing target period. Fewer than three eligible windows or unsafe evaluation totals is limited evaluation; no accuracy percentage is fabricated.

Purchasing gaps and pack counts suppress only tightly bounded floating-point residue at equality/integer boundaries. A mathematically covered target no longer triggers MOQ because of a binary-number remainder; meaningful fractional gaps still round up. Quantities are precise outputs of an estimated-demand calculation, not guaranteed future purchase needs.

Existing historical snapshots are not rewritten. Recommendations without the corrected calculation version cannot be approved (`409 STALE_CALCULATION`); generate a new forecast run and new recommendations. List responses retain coverage, demand outlook and reliability while omitting bulky daily forecast and backtest-window arrays. Existing endpoint names, authentication, ownership and lifecycle contracts are preserved.
