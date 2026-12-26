export type HistoryInvoice = {
  _id: string;
  invoiceNumber?: string;
  customer?: { _id?: string; name?: string } | null;
  customerName?: string;
  invoiceDate?: string;
  createdAt?: string;
  dueDate?: string;
  grandTotal?: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  status?: string;
  cancelledAt?: string;
  payments?: { amount: number; method: string; requestId?: string; paidAt?: string }[];
  returnAdjustment?: number;
};
export type HistoryFilters = { search: string; from: string; to: string; status: string };
export function customerName(invoice: HistoryInvoice) {
  return invoice.customerName || invoice.customer?.name || "Walk-in customer";
}
export function canReceivePayment(invoice: HistoryInvoice) {
  return invoice.status !== "CANCELLED" && !invoice.cancelledAt && (invoice.balanceAmount ?? 0) > 0;
}

function isCreditBill(invoice: HistoryInvoice) {
  if (invoice.status === "CANCELLED" || invoice.cancelledAt) return false;
  // Creation records at most one unkeyed receipt. Later payments have retry keys.
  const receipts = invoice.payments ?? [];
  return canReceivePayment(invoice) || invoice.paymentStatus === "SETTLED"
    || (invoice.returnAdjustment ?? 0) > 0 || receipts.length > 1
    || receipts.some(p => p.requestId || (p.paidAt && invoice.createdAt &&
      p.paidAt.slice(0, 10) > invoice.createdAt.slice(0, 10)));
}

export function filterInvoices(invoices: HistoryInvoice[], filters: HistoryFilters, credit = false) {
  const query = filters.search.trim().toLocaleLowerCase();
  return invoices.filter(invoice => {
    if (credit && !isCreditBill(invoice)) return false;
    const rawDate = invoice.invoiceDate || invoice.createdAt;
    const date = rawDate ? new Date(rawDate) : null;
    const day = date && !Number.isNaN(date.getTime())
      ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : "";
    return (!query || (invoice.invoiceNumber || "").toLocaleLowerCase().includes(query) || customerName(invoice).toLocaleLowerCase().includes(query))
      && (!filters.from || (!!day && day >= filters.from))
      && (!filters.to || (!!day && day <= filters.to))
      && (filters.status === "OUTSTANDING" ? canReceivePayment(invoice)
        : !filters.status || invoice.paymentStatus === filters.status);
  });
}
export function summarizeInvoices(invoices: HistoryInvoice[]) {
  const totals = invoices.reduce((sum, invoice) => ({
    sales: sum.sales + (invoice.grandTotal || 0),
    paid: sum.paid + (invoice.paidAmount || 0),
    pending: sum.pending + (invoice.balanceAmount ?? Math.max((invoice.grandTotal || 0) - (invoice.paidAmount || 0), 0)),
  }), { sales: 0, paid: 0, pending: 0 });
  return { ...totals, count: invoices.length };
}

// Due dates are stored as calendar dates at UTC midnight. Due today is still current.
export function summarizeCreditBills(invoices: HistoryInvoice[], now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  let outstanding = 0;
  let overdue = 0;
  for (const invoice of invoices) {
    if (!canReceivePayment(invoice)) continue;
    const cents = Math.round((invoice.balanceAmount ?? 0) * 100);
    outstanding += cents;
    if (invoice.dueDate && Date.parse(invoice.dueDate) < today) overdue += cents;
  }
  return { count: invoices.length, outstanding: outstanding / 100, overdue: overdue / 100 };
}

const businessDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// The invoice API supplies balances and statuses computed by the settlement service.
export function summarizeReceivables(invoices: HistoryInvoice[], now = new Date()) {
  const dateParts = Object.fromEntries(businessDate.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = Date.UTC(Number(dateParts.year), Number(dateParts.month) - 1, Number(dateParts.day));
  const customers = new Map<string, { key: string; name: string; cents: number }>();
  let outstandingCents = 0;
  let creditBills = 0;
  let overdueBills = 0;
  let partiallyPaid = 0;

  for (const invoice of invoices) {
    const { paymentStatus, balanceAmount, dueDate } = invoice;
    if (paymentStatus !== "PENDING" && paymentStatus !== "PARTIAL") continue;
    if (!canReceivePayment(invoice)) continue;

    const cents = Math.round((balanceAmount ?? 0) * 100);
    outstandingCents += cents;
    creditBills++;
    if (paymentStatus === "PARTIAL") partiallyPaid++;
    // An invoice's due date is stored as a calendar date at UTC midnight.
    if (dueDate && Date.parse(dueDate) < today) overdueBills++;

    // Walk-ins and deleted customer records lack a verified customer identity.
    const key = invoice.customer?._id ? `customer:${invoice.customer._id}` : `invoice:${invoice._id}`;
    const existing = customers.get(key);
    if (existing) {
      existing.cents += cents;
    } else {
      const name = invoice.customer?.name?.trim() || invoice.customerName?.trim()
        || (invoice.customer ? "Unnamed customer" : "Walk-in customer");
      customers.set(key, { key, name, cents });
    }
  }

  return {
    totalOutstanding: outstandingCents / 100,
    creditBills,
    overdueBills,
    partiallyPaid,
    customers: [...customers.values()]
      .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name))
      .slice(0, 5)
      .map(({ key, name, cents }) => ({ key, name, outstanding: cents / 100 })),
  };
}
