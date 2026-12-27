![IntelliBill ERP — GST Billing, Inventory & Accounting ERP](docs/images/intellibill-banner.jpg)

# IntelliBill ERP

A GST-enabled ERP and billing system for wholesalers, distributors, retailers, supermarkets, medical stores and trading businesses. IntelliBill brings billing, inventory, purchases, accounting, customer/supplier management and reporting into a single application.

> **Status:** Under active development. Core backend modules (billing, inventory, purchases, returns, accounting, RBAC, forecasting, and WhatsApp delivery) are implemented alongside the Next.js frontend.

---

## Features

![IntelliBill ERP Workflow — POS Invoicing, Inventory Management, Accounting Ledger, and Business Analytics](docs/images/erp-workflow.jpg)

### Sales
- GST invoice creation with multiple items and MRP-inclusive pricing (GST is extracted automatically)
- Walk-in customers or saved customers
- Partial payments, multiple payment methods (cash, UPI, bank, card)
- Editable grand total (discount/round-off, never above the calculated total)
- Customer advances with automatic consumption on new invoices
- Sales returns with stock restoration and outstanding adjustment
- Auto-incrementing invoice numbers per financial year (e.g. `1/26-27`)

### Purchases
- Purchase bills linked to suppliers and inventory products
- Per-item GST, discounts, round-off, due dates
- Supplier payments (initial and later) with overpayment protection
- Supplier credits created from purchase returns and auto-applied to new purchases
- Purchase returns with stock deduction

### Inventory
- Product CRUD with category, MRP, GST rate, HSN code, reorder level
- Automatic stock changes on sales, purchases and returns
- Low-stock and out-of-stock alerts

### Accounting
- Double-direction ledger (credit/debit) for cash, UPI, bank and card
- Opening balances, business expenses, running balances
- Payments, advances and returns automatically post to the ledger

### WhatsApp Agent (Zero API Cost)

![Automated GST Invoice Delivery and Sales Analytics](docs/images/whatsapp-billing-analytics.jpg)

- Direct GST Invoice PDF delivery and buyer payment reminders via QR-linked WhatsApp Web (`@whiskeysockets/baileys`) with ₹0 Meta Cloud API cost
- Free `wa.me` click-to-chat message previews and fallback links
- Serialized anti-spam pacing, weekly IST deduplication, dry-run reminder sweeps, and live delivery/read receipt tracking
- See [`backend/WHATSAPP_AGENT_SETUP.md`](backend/WHATSAPP_AGENT_SETUP.md) for setup and guardrails

### Reports & Dashboard
- Dashboard: sales, purchases, balances, outstanding amounts, low stock, recent invoices, sales trend chart
- Sales, Purchase and GST reports with date filters (CGST / SGST / IGST, net GST)
- Client-side PDF invoice generation (`jspdf`) and credit bill management

### Sales Prediction
- Sales prediction overview and per-product demand forecasts (`/sales-prediction`)

### Users & RBAC
- Role-based access control across `admin`, `manager`, and `staff` roles with enforced backend route permissions and role/status management UI (`/users`)

### UI
- Warm, ledger-inspired design with light and dark themes
- Collapsible sidebar, responsive layout, POS-style invoice screen with keyboard shortcuts (`F2` find product, `Ctrl/Cmd + S` save)

---

## Tech Stack

| Layer     | Technology |
|-----------|------------|
| Frontend  | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, lucide-react, jsPDF |
| Backend   | Node.js, Express 5, Mongoose 9, `@whiskeysockets/baileys`, `tesseract.js`, `pdf-parse`, `multer`, `qrcode` |
| Database  | MongoDB |
| Auth & RBAC | JWT (`jsonwebtoken`), `bcryptjs` password hashing, permission-based RBAC middleware |

---

## Project Structure

```
.
├── docs/
│   └── images/            # README illustrations and visual assets
├── backend/
│   ├── config/            # MongoDB connection
│   ├── controllers/       # Business logic (invoices, purchases, ledger, reports, ...)
│   │   └── reports/       # Sales, purchase and GST report controllers
│   ├── middleware/        # JWT auth, RBAC, upload, and WhatsApp middleware
│   ├── models/            # Mongoose schemas
│   ├── routes/            # Express routers
│   ├── services/          # WhatsApp agent/delivery workers, PDF & seeding services
│   ├── tests/             # Backend Node test suite
│   ├── PROJECT_NOTES.md   # Detailed roadmap and status
│   ├── seedDemo.js        # Demo business data seeder
│   ├── seedUsers.js       # Default RBAC accounts seeder
│   └── server.js          # App entry point
└── frontend/
    ├── tests/             # Frontend tests
    └── src/
        ├── app/           # Next.js pages (dashboard, sales, users, ...)
        ├── components/    # AppShell and invoice UI components
        ├── hooks/         # useInvoice (invoice state + calculations)
        └── lib/           # Shared helpers (invoice math)
```

---

## Getting Started

### Prerequisites
- Node.js 18+ (20+ recommended)
- A MongoDB instance (local or MongoDB Atlas)

### 1. Clone the repository

```bash
git clone https://github.com/ismailqamri/intellibill.git
cd intellibill
```

### 2. Backend setup

```bash
cd backend
npm install
```

Create `backend/.env`:

```env
PORT=5001
MONGODB_URI=mongodb://localhost:27017/intellibill
JWT_SECRET=replace-with-a-long-random-secret
```

Start the server:

```bash
npm run dev     # development (nodemon)
npm start       # production
```

The API runs at `http://localhost:5001`.

### 3. Frontend setup

```bash
cd frontend
npm install
```

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:5001/api
```

Start the app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### 4. Seed demo data & shared RBAC logins

When the backend starts, it automatically ensures the three default RBAC accounts exist so teammates share identical login credentials across machines. To populate full demo data (company profile, products, customers, suppliers, purchases, invoices, expenses, and ledger entries for all three roles), run:

```bash
cd backend
npm run seed          # idempotent seed (keeps existing records)
npm run seed:reset    # clean reset + reseed all demo records & default passwords
npm run seed:users    # seed only the 3 default RBAC accounts
```

| Role | Email (Login ID) | Password |
|------|------------------|----------|
| **Administrator** (`admin`) | `admin@intellibill.local` | `Admin@1234` |
| **Manager** (`manager`) | `manager@intellibill.local` | `Manager@1234` |
| **Staff** (`staff`) | `staff@intellibill.local` | `Staff@1234` |

> Set `AUTO_SEED_DEFAULT_USERS=false` in `backend/.env` if you want to disable automatic default account seeding on server startup in production.

---

## API Overview

Base URL: `/api`

| Module | Endpoints |
|--------|-----------|
| Auth | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| Users & RBAC | `GET /users/roles/matrix`, `GET/POST /users`, `PATCH /users/:id/role`, `PATCH /users/:id/status`, `DELETE /users/:id` |
| Products | `GET/POST /products`, `GET/PUT/DELETE /products/:id` |
| Customers | `GET/POST /customers`, `GET/PUT/DELETE /customers/:id`, `GET /customers/:id/summary` |
| Suppliers | `GET/POST /suppliers`, `GET/PUT/DELETE /suppliers/:id`, `GET /suppliers/:id/summary` |
| Company Settings | `GET/POST /settings` |
| Invoices | `GET/POST /invoices`, `GET /invoices/:id`, `POST /invoices/:id/payment` |
| Invoice Editing | `PUT /invoice-edit/:id` |
| Purchases | `GET/POST /purchases`, `GET /purchases/:id`, `POST /purchases/:id/payment` |
| Sales Returns | `POST /sales-returns` |
| Purchase Returns | `POST /purchase-returns` |
| Customer Advances | `GET/POST /customer-advances`, `GET /customer-advances/customer/:id` |
| Supplier Credits | `GET /supplier-credits`, `GET /supplier-credits/supplier/:id` |
| Expenses | `GET/POST /expenses` |
| Ledger | `GET /ledger`, `GET /ledger/summary` |
| Opening Balance | `GET/POST /opening-balance` |
| Dashboard | `GET /dashboard` |
| Reports | `GET /reports/sales`, `GET /reports/purchases`, `GET /reports/gst` (query: `from`, `to` as `YYYY-MM-DD`) |
| Sales Prediction | `GET /sales-prediction/overview`, `GET /sales-prediction/products/:productId` |
| WhatsApp Agent | `GET /whatsapp-agent/status`, `POST /whatsapp-agent/connect`, `POST /whatsapp-agent/invoices/:id/send-invoice`, `POST /whatsapp-agent/invoices/:id/send-reminder`, `POST /whatsapp-agent/run-reminders`, `GET /whatsapp-agent/history` |
| WhatsApp Invoice Delivery | `/whatsapp-invoice-delivery/*` |

Protected routes expect an `Authorization: Bearer <token>` header.

---

## Backend tests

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

Run the backend suite from the repository root with the test URI:

```sh
cd backend
TEST_MONGODB_URI='mongodb://127.0.0.1:27146/intellibill_integration_test?replicaSet=legacyTest' npm test
```

Stop the disposable replica set after the tests finish.

---

## Roadmap

| Phase | Area | Status |
|-------|------|--------|
| 1 | Foundation (auth, products, customers, settings) | Mostly complete |
| 2 | Sales (invoices, payments, advances, returns) | Core complete; returns UI in progress |
| 3 | Purchases and suppliers | In progress |
| 4 | Inventory | Core complete |
| 5 | Accounting and ledgers | Core complete |
| 6 | Staff roles and permissions (RBAC) | Core complete; activity logs & signatures pending |
| 7 | Expenses | Core complete |
| 8 | Forecasting & automation (sales prediction, OCR deps) | Sales prediction implemented; OCR bill-scan UI pending |
| 9 | Reports and dashboard | Core complete; more reports pending |
| 10 | PDF generation and WhatsApp integration | Implemented (jsPDF invoices + WhatsApp agent & delivery) |
| 11 | UI/UX polish and mobile testing | In progress |
| 12 | Integration testing and production readiness | In progress |

Upcoming work includes: finishing remaining Purchases/Returns UI flows, customer statements and supplier ledgers, quotations, supplier advances, owner transactions, activity logs, end-to-end OCR bill scanning UI, and full integration test coverage. See [`backend/PROJECT_NOTES.md`](backend/PROJECT_NOTES.md) for the full breakdown.

---

## Known Limitations

- Sales and purchase returns are not yet subtracted in the GST summary report (`gstReportController.js`).
- Invoice editing (`invoiceEditController.js`) recalculates totals using `product.price` + exclusive GST rather than the MRP-inclusive GST extraction logic used at invoice creation time.
- Activity logs, user signatures, quotations, and end-to-end OCR bill-scanning UI are still pending.

---

## Scripts

**Backend**

| Command | Description |
|---------|-------------|
| `npm run dev` | Start with nodemon |
| `npm start` | Start with Node |
| `npm test` | Run backend unit/integration tests (`node --test`) |
| `npm run seed` | Seed default RBAC users and demo business data for all roles |
| `npm run seed:reset` | Reset demo business data and restore default RBAC passwords |
| `npm run seed:users` | Seed only the 3 default RBAC accounts (`admin`, `manager`, `staff`) |
| `npm run seed:users:reset` | Reset and reseed only the 3 default RBAC accounts |

**Frontend**

| Command | Description |
|---------|-------------|
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm test` | Run frontend helper tests (`node --test`) |

---

## License

Licensed under the [MIT License](LICENSE).
