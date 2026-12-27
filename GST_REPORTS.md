# GST returns in IntelliBill

## Run and review

Use the checkout on `feat/gst-management`. It uses the existing Express API, Next.js app and MongoDB collections. No data migration, seeding or new dependency is required. Use Node 22.23 or a compatible version and MongoDB 5 or later for the aggregation joins.

1. In `backend`, run `npm ci`. Configure the existing environment variables `MONGODB_URI` and `JWT_SECRET`. Set `AUTO_SEED_DEFAULT_USERS=false` to skip the existing startup seed. Start the normal API with `npm start` on port 5001.
2. In a second terminal in `frontend`, run `npm ci`, then `npm run dev`. The API defaults to `http://localhost:5001/api`. Set `NEXT_PUBLIC_API_URL` before starting or building if needed.
3. Sign in as a manager or administrator. Choose **GST** in the sidebar. The default range is month-to-date in India. Apply a date range and switch between GSTR-1 and GSTR-3B. The two views share one result. Review checks across both returns before relying on totals.

## API

`GET /api/reports/gst/returns?from=2025-03-01&to=2025-03-31` requires a bearer JWT and `reports:read`. Both dates are required, inclusive in Asia/Kolkata, and limited to 366 days. Unknown query keys are rejected. The handler returns 400 for invalid periods, 401 for unauthenticated requests, 403 for insufficient permissions and a generic 500 for processing errors.

The JSON response contains `from`, `to` and `report`. Values are in rupees. Each tax block has taxable, cgst, sgst, igst and total (tax only). Sales and purchases are gross of credits, salesReturns and purchaseReturns are signed negative, outward and inward are net. The report includes counts, buyers, locations, hsn, provisional, balance, payable, issueCount and up to 100 issue details. The older `GET /api/reports/gst` remains a separate gross summary for the legacy Reports screen and is now account-scoped.

## Records and calculations

| Existing record | Fields and use |
| --- | --- |
| Invoice | user, invoiceNumber, invoiceDate, status, cancelledAt, customer and items |
| Purchase | user, billNumber, purchaseDate, supplier, taxMode, items and taxable additionalCharges |
| Both headers | taxableAmount, cgst, sgst, igst and totalTax |
| SalesReturn and PurchaseReturn | invoice or purchase, returnNumber, createdAt, totalAmount, items.product, quantity and purchaseItemId where available |
| Customer and Supplier | Current account-owned gstNumber |
| Product | Account-owned hsnCode as a review hint only |

The account boundary is the authenticated user ID. There is no shared company key on these documents. Unowned transactions are excluded. Return ownership is established by joining to the original. Orphans without an owned original are omitted. The queries stream projected records with aggregation cursors. There are no writes, snapshots or copies of transaction data.

- Invoice date and purchase date determine the original period. Return creation time determines the adjustment period, including returns on earlier documents. Cancelled originals and their notes are excluded. Reapply dates after editing records.
- Calculations use integer paise per component. The stored split determines supply type. IGST indicates interstate, CGST or SGST indicates intrastate, mixed components need review and a zero split is undetermined. There is no reliable place-of-supply snapshot. A wrongly recorded split is not automatically repaired.
- Original item amount totals are compared with the taxable and tax-inclusive headers to handle both invoice formats. GST rates provide allocation weights only. Taxable amounts and each recorded tax component are distributed separately with cumulative rounding. Purchase amounts include line discounts. Taxable charges participate in allocation and are not reversed by product-only returns.
- Matching uses purchase line ID where available, otherwise a unique product ID. Credits reverse the proportional original allocations. Earlier notes consume quantity and rounding residue. Ambiguous or excessive quantities are excluded and flagged. Historical returns with a different gross amount are flagged. No balance, ledger or stock record changes.
- Conventional GSTINs are trimmed, uppercased and checked for syntax, state prefix and checksum. Missing GSTINs are B2C. Invalid GSTINs and inaccessible referenced contacts are marked Review. This does not verify live registration. Changes to current contacts can affect earlier periods.
- The HSN summary uses the original item hsnCode. Missing or invalid 4, 6 or 8 digit formats are grouped as Unverified and flagged. No official HSN master validation is performed.
- Net output GST less provisional purchase GST gives a signed aggregate balance. Estimated payable is the greater of zero and that balance. The provisional calculation includes only format-validated registered suppliers with consistent headers and allocatable lines, net of relevant returns. It does not establish credit eligibility.

These are working summaries. Check GSTR-2B, tax-head restrictions, blocked ITC, reversals, previous balances and statutory adjustments independently. Export, exempt and nil-rated schedules, amendments, reverse charge, cess, interest and late fees are not separately implemented. No filing, ARN creation, portal connection or official validation is provided.

## Verification

From backend run `node --test tests/gstReturns.test.js`. For `node --test tests/gstReturns.integration.test.js` and `npm test`, use the disposable loopback replica set and TEST_MONGODB_URI specified in [the existing test guide](backend/procurement/SETUP_GUIDE.md). Never use a production database for these tests.

From frontend run `npm run lint`, `npm test` and `npm run build`. For the changed frontend files alone run `npx eslint src/app/gst src/hooks/useGSTReturns.ts src/components/AppShell.tsx src/lib/rbac.ts --max-warnings 0`.

## File map

New backend files

- `backend/controllers/reports/gstReturnsController.js` validates the account and period.
- `backend/services/gstReportData.js` joins and streams the owned records.
- `backend/services/gstReturns.js` classifies, allocates, validates and aggregates.
- `backend/tests/gstReturns.test.js` and `backend/tests/gstReturns.integration.test.js` cover calculations, authenticated HTTP and isolation.

New frontend files

- `frontend/src/hooks/useGSTReturns.ts` loads and types the response.
- `frontend/src/app/gst/page.tsx` contains the two views and shared controls.
- `frontend/src/app/gst/page.module.css` scopes the responsive layout.

Updated existing files

- `backend/routes/gstReportRoutes.js` registers the authenticated endpoint.
- `backend/controllers/reports/gstReportController.js` scopes the existing summary.
- `frontend/src/components/AppShell.tsx` adds the single sidebar entry.
- `frontend/src/lib/rbac.ts` guards the route.
