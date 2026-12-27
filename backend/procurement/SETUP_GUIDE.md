# IntelliBill Predictive Procurement setup

## Runtime and configuration

Use the existing backend MongoDB connection/JWT configuration and frontend API URL. No procurement secrets, environment variables, external ML service, scheduler, Python service or new npm dependencies are required.

The existing frontend API base defaults to `http://localhost:5001/api`; use the project's existing `NEXT_PUBLIC_API_URL` configuration if deployed elsewhere. It is compiled into the frontend build. The Next build fetches the application's existing Google fonts and needs network access.

Start the backend and frontend in separate terminals from the repository root.

```sh
cd backend
npm start
```

```sh
cd frontend
npm run dev
```

For production use the existing `npm run build` / `npm start` frontend workflow. No source data migration is required. New collections are `supplierproductpolicies`, `procurementforecastruns`, and `procurementrecommendations`. Mongoose initializes their indexes before module writes; the database account must allow creating these collections and indexes. There are no new Product/Invoice/Purchase/Supplier fields. Keep owner/key, owner/product/supplier, active-preferred and owner/run/product unique indexes intact. Existing model indexes and data are unchanged.

## Owner prerequisites

Sign in with an existing IntelliBill account. Products, invoices and suppliers must carry that exact User ObjectId in `user`. Ownerless records are deliberately excluded; do not claim them by name or bypass ownership. The procurement catalog avoids existing legacy endpoints that expose ownerless data. There is no shared-business membership mapping in the current application.

## Use the module

1. Open **Procurement** in the sidebar (`/procurement`).
2. Configure a supplier-product policy: delivery lead time, MOQ, pack size, safety stock and active/preferred flags. Credit days remain payment terms.
3. Select up to 20 owned products. Pagination supports larger catalogs; selections remain across pages. Choose completed IST history dates (up to 366) and a 7/14/30-day horizon.
4. Generate forecasts. Review gaps, training observations, method and rolling evaluation. The chart includes recorded quantities, future estimates and the latest eligible historical backtest window. The expandable table provides readable daily values.
5. If history ends yesterday, choose a 1–30-day review period and generate draft recommendations. Target demand covers lead time plus review period, not necessarily the chart horizon.
6. Open Details / review. Check on-hand stock, assumptions, supplier, target, rounding, missing data and priority. Mark reviewed, then approve or reject.
7. Approval stores the decision only. Use existing purchase workflows separately after checking actual inbound/commitments/units/stock usability. Refresh forecasts if stock, policy or date changes.
8. Saved forecast history and paginated recommendations preserve prior runs and decisions. Existing recommendation inputs are never silently overwritten by retries or policy edits.

Summary cards cover the visible recommendation records, not the entire database. Total suggested units are explicitly unconverted across products. Page states cover loading, no products/history/policies, insufficient data, API failure and blocked recommendations. Policy deactivation preserves prior snapshots.

## Data and reliability limitations

- Forecasting deliberately requires at least 14 consecutive completed usable dates at the cutoff. Sparse products often return insufficient data. Missing dates are unknown, never zero. Older gaps remain flagged even when a recent contiguous block can train.
- Phase 1 rejects zero/nonpositive invoice quantities as invalid source lines. The statistical engine handles explicitly observed zero mathematically, but no real zero-demand dates can currently be established from an absence of invoices.
- These are transparent statistical baselines, not complex ML. Method choice uses available contiguous history, not a claim of optimal model selection. There is no confidence interval or accuracy score.
- Backtests are retrospective over today's mutable invoice history, not historical as-of databases. Up to 12 overlapping windows can reuse evaluation dates; sample count is not independent evidence. Few windows are flagged insufficient evaluation.
- Gross sales do not reveal lost demand, stockout effects, business closures or returns-adjusted demand. Units/trading calendars/historical stock availability are missing.
- Product.stock is assumed usable; no reliable inbound, commitments or receipt ledger exists. These are on-hand-based estimates. Neither historical purchases nor unpaid bills imply goods in transit.
- Reliable current supplier purchasing cost is unavailable. Estimated cost remains null; Product.price is a selling price.
- Current inventory reads are snapshots, not reservations or transactions. Approval rejects observed stale stock/policy/date but cannot prevent stock changing afterward.
- Supplier delivery lead time is explicitly configured. Existing free-text supplier labels and credit terms are never inferred as procurement policies.
- No automatic purchase/order creation, stock updates, WhatsApp activity or scheduling is introduced.

## Verification commands

Run each command block from the repository root.

Backend regression tests and procurement lint. Configure the disposable MongoDB instance below before running the full backend suite.

```sh
cd backend
npm test
../frontend/node_modules/.bin/eslint --config procurement/eslint.config.cjs procurement/*.js procurement/models/*.js tests/procurement*.js --no-cache
```

Frontend checks:

```sh
cd frontend
npm test
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/eslint src/app/procurement src/components/AppShell.tsx --no-cache
npm run build
```

### Disposable MongoDB for integration tests

Use a fresh temporary data directory and a loopback-only MongoDB replica set. Never use the application MongoDB URL or data directory. Start MongoDB in a separate terminal:

```sh
test_db_dir="$(mktemp -d)"
mongod --dbpath "$test_db_dir" --bind_ip 127.0.0.1 --port 27146 --replSet legacyTest
```

Initialize the new instance and wait for it to become primary:

```sh
mongosh --host 127.0.0.1 --port 27146 --eval 'rs.initiate({_id:"legacyTest",members:[{_id:0,host:"127.0.0.1:27146"}]})'
```

Set `TEST_MONGODB_URI` in the shell running the tests. Use the MongoDB protocol, host `127.0.0.1`, port `27146`, database `intellibill_integration_test`, and the single query parameter `replicaSet=legacyTest`. Leave credentials out of the URL. The tests reject missing or different configuration before connecting. Each suite creates a uniquely named fixture database on the dedicated instance.

Run all five suites from the backend directory:

```sh
node --test tests/invoicePayments.integration.test.js tests/legacySupplierCompatibility.integration.test.js tests/procurementModule.integration.test.js tests/purchaseFullSettlement.integration.test.js tests/purchasePayment.integration.test.js
```

Stop the disposable instance when testing is complete. The original demand-history suite still uses its separate `PROCUREMENT_TEST_MONGODB_URI` setting and its own disposable instance on port 27141.

## Purchasing-assistant dashboard update

The purchase recommendation list now appears before forecast controls and charts. It shows stock snapshot/date, expected demand for 7/14/30 days, bounded stock coverage, supplier lead time, final order quantity, supplier, calculation reason and evaluation evidence. Filters distinguish Purchase required, No purchase required and Needs data on the current page/generation, with risk ordering within that page. These are saved calculations, not continuously refreshed live stock.

Use **Analyze & recommend purchases** after selecting products, historical dates and the review period to run the existing forecast and draft-recommendation APIs together. The separate forecast and saved-run paths remain available. Purchasing target demand still covers lead time plus review period; the three standard horizons are comparisons, not three independently added orders.

Older saved calculations are preserved, labelled for regeneration and excluded from approval until a fresh run uses the corrected purchase calculation. No recommendation approval creates a purchase or changes stock. Stock coverage fractions assume uniform consumption within the shortage day; no observed shortage within the evaluated period is shown as an “at least” lower bound.
