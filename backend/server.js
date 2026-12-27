const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const productRoutes = require("./routes/productRoutes");
const customerRoutes = require("./routes/customerRoutes");
const companySettingsRoutes = require("./routes/companySettingsRoutes");
const invoiceRoutes = require("./routes/invoiceRoutes");
const expenseRoutes = require("./routes/expenseRoutes");
const supplierRoutes = require("./routes/supplierRoutes");
const purchaseRoutes = require("./routes/purchaseRoutes");
const invoiceEditRoutes = require("./routes/invoiceEditRoutes");
const ledgerRoutes = require("./routes/ledgerRoutes");
const openingBalanceRoutes = require("./routes/openingBalanceRoutes");
const customerAdvanceRoutes = require("./routes/customerAdvanceRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const salesReturnRoutes = require("./routes/salesReturnRoutes");
const purchaseReturnRoutes = require("./routes/purchaseReturnRoutes");
const supplierCreditRoutes =require("./routes/supplierCreditRoutes");
const gstReportRoutes = require("./routes/gstReportRoutes");
const salesReportRoutes = require("./routes/salesReportRoutes");
const purchaseReportRoutes = require("./routes/purchaseReportRoutes");
const salesPredictionRoutes = require("./routes/salesPredictionRoutes");

dotenv.config();

const databaseReady = connectDB();

const path = require("path");

const app = express();

app.use(cors());
const whatsapp = require("./routes/whatsappRoutes");
app.use("/api/whatsapp/webhook", whatsapp.webhookRouter);
const invoiceDelivery = require("./routes/whatsappInvoiceDeliveryRoutes");
app.use("/api/whatsapp-invoice-delivery/webhook", invoiceDelivery.webhookRouter);
app.use(express.json());
app.use("/api/procurement", require("./procurement/routes").router);
app.use("/api/whatsapp-diagnostic", require("./routes/whatsappDiagnosticRoutes").router);
app.use("/api/whatsapp-invoice-delivery", invoiceDelivery.router);
app.use("/api/whatsapp-agent", require("./routes/whatsappAgentRoutes").router);
app.use("/api/whatsapp", whatsapp.router);
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/products", productRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/settings", companySettingsRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/suppliers", supplierRoutes);
app.use("/api/purchases", purchaseRoutes);
app.use("/api/invoice-edit", invoiceEditRoutes);
app.use("/api/ledger", ledgerRoutes);
app.use("/api/opening-balance", openingBalanceRoutes);
app.use("/api/customer-advances", customerAdvanceRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/sales-returns", salesReturnRoutes);
app.use("/api/purchase-returns", purchaseReturnRoutes);
app.use("/api/supplier-credits",supplierCreditRoutes);
app.use("/api/reports", gstReportRoutes);
app.use("/api/reports", salesReportRoutes);
app.use("/api/reports", purchaseReportRoutes);
app.use("/api/sales-prediction", salesPredictionRoutes.router);


app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "IntelliBill Backend Running"
  });
});

const PORT = process.env.PORT || 5001;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// Ensure default RBAC accounts (admin, manager, staff) exist so teammates share identical login credentials.
databaseReady.then(async () => {
  if (process.env.AUTO_SEED_DEFAULT_USERS !== "false") {
    const { ensureDefaultUsers } = require("./services/seedDefaultUsers");
    const { created } = await ensureDefaultUsers();
    if (created.length) {
      console.log(`Seeded default RBAC accounts: ${created.join(", ")}`);
    }
  }
}).catch((err) => console.error("Default RBAC user seeding failed:", err.message));

// Indexes must exist before any scheduler dispatch. Credentials and sending stay server-side.
databaseReady.then(async () => {
  await require("./middleware/whatsappMiddleware").initializeWhatsApp();
  require("./services/whatsappScheduler").startWhatsAppScheduler();
}).catch(() => console.error("WhatsApp initialization failed; scheduler was not started."));

// Separate durable invoice-delivery queue; defaults to local PDF generation and dry-run only.
databaseReady.then(async () => {
  await require("./middleware/whatsappInvoiceDeliveryMiddleware").initializeInvoiceDelivery();
  require("./services/whatsappInvoiceDeliveryWorker").startInvoiceDeliveryWorker();
}).catch(() => console.error("Invoice delivery worker could not initialize."));

// Free Direct WhatsApp Web Agent: live receipt sync, optional saved-session restore, and weekly reminder agent.
databaseReady.then(async () => {
  await require("./middleware/whatsappMiddleware").initializeWhatsApp();
  await require("./middleware/whatsappInvoiceDeliveryMiddleware").initializeInvoiceDelivery();
  const agentSession = require("./services/whatsappAgentSession");
  const agentService = require("./services/whatsappAgentService");
  agentSession.onReceipt((receipt) => agentService.applyDeliveryReceipt(receipt));
  if (process.env.WHATSAPP_AGENT_AUTO_RESTORE !== "false") {
    await agentSession.restoreSavedSessions();
  }
  require("./services/whatsappAgentScheduler").startWhatsAppAgentScheduler();
}).catch(() => console.error("WhatsApp Agent could not initialize."));
