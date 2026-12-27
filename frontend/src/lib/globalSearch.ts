export type GlobalSearchCategory =
  | "Pages"
  | "Invoices"
  | "Customers"
  | "Products"
  | "Suppliers"
  | "Purchases";

export type GlobalSearchPage = {
  label: string;
  path: string;
  keywords?: string[];
};

export type GlobalSearchInvoice = {
  _id: string;
  invoiceNumber?: string;
  customer?: { name?: string; phone?: string } | null;
  customerName?: string;
  walkInCustomer?: { name?: string; phone?: string } | null;
  grandTotal?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  invoiceDate?: string;
  createdAt?: string;
};

export type GlobalSearchCustomer = {
  _id: string;
  name?: string;
  phone?: string;
  gstNumber?: string;
  email?: string;
  outstanding?: number;
};

export type GlobalSearchProduct = {
  _id: string;
  name?: string;
  sku?: string;
  category?: string;
  hsnCode?: string;
  barcode?: string;
  price?: number;
  stock?: number;
};

export type GlobalSearchSupplier = {
  _id: string;
  name?: string;
  phone?: string;
  gstNumber?: string;
  email?: string;
};

export type GlobalSearchPurchase = {
  _id: string;
  billNumber?: string;
  supplier?: { name?: string } | null;
  supplierName?: string;
  grandTotal?: number;
  paymentStatus?: string;
  purchaseDate?: string;
  createdAt?: string;
};

export type GlobalSearchItem = {
  id: string;
  category: GlobalSearchCategory;
  title: string;
  subtitle: string;
  meta?: string;
  href: string;
  searchTargetPath?: string;
  searchTargetQuery?: string;
};

export type GlobalSearchInput = {
  query: string;
  pages?: GlobalSearchPage[];
  invoices?: GlobalSearchInvoice[];
  customers?: GlobalSearchCustomer[];
  products?: GlobalSearchProduct[];
  suppliers?: GlobalSearchSupplier[];
  purchases?: GlobalSearchPurchase[];
  limitPerGroup?: number;
};

const formatInr = (value: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);

function matchScore(query: string, fields: Array<string | undefined | null>): number {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return 1;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const cleanedFields = fields
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);

  if (!cleanedFields.length) return 0;

  const joined = cleanedFields.join(" ");
  if (!tokens.every((token) => joined.includes(token))) {
    return 0;
  }

  let best = 1;
  for (const field of cleanedFields) {
    if (field === normalized) best = Math.max(best, 100);
    else if (field.startsWith(normalized)) best = Math.max(best, 70);
    else if (field.includes(normalized)) best = Math.max(best, 40);
  }
  return best;
}

function rankAndPick<T>(
  items: T[],
  query: string,
  getFields: (item: T) => Array<string | undefined | null>,
  toResult: (item: T) => GlobalSearchItem,
  limit: number
): GlobalSearchItem[] {
  const scored: Array<{ score: number; index: number; result: GlobalSearchItem }> = [];
  items.forEach((item, index) => {
    const score = matchScore(query, getFields(item));
    if (score > 0) {
      scored.push({ score, index, result: toResult(item) });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.result);
}

function invoiceCustomerLabel(invoice: GlobalSearchInvoice): string {
  return (
    invoice.customer?.name ||
    invoice.walkInCustomer?.name ||
    invoice.customerName ||
    "Walk-in customer"
  );
}

export function buildGlobalSearchResults({
  query,
  pages = [],
  invoices = [],
  customers = [],
  products = [],
  suppliers = [],
  purchases = [],
  limitPerGroup = 5,
}: GlobalSearchInput): GlobalSearchItem[] {
  const trimmed = query.trim();
  const limit = Math.max(1, limitPerGroup);

  const pageResults = rankAndPick(
    pages,
    trimmed,
    (page) => [page.label, page.path, ...(page.keywords || [])],
    (page) => ({
      id: `page:${page.path}`,
      category: "Pages",
      title: page.label,
      subtitle: page.path,
      meta: "Go to page",
      href: page.path,
    }),
    trimmed ? limit : Math.max(limit, 8)
  );

  // When query is empty, show quick navigation pages plus a few recent invoices/customers.
  const entityLimit = trimmed ? limit : 3;

  const invoiceResults = rankAndPick(
    invoices,
    trimmed,
    (invoice) => [
      invoice.invoiceNumber,
      invoice.customer?.name,
      invoice.customer?.phone,
      invoice.walkInCustomer?.name,
      invoice.walkInCustomer?.phone,
      invoice.customerName,
      invoice.paymentStatus,
    ],
    (invoice) => ({
      id: `invoice:${invoice._id}`,
      category: "Invoices",
      title: invoice.invoiceNumber || "Invoice",
      subtitle: invoiceCustomerLabel(invoice),
      meta: `${formatInr(invoice.grandTotal || 0)} · ${invoice.paymentStatus || "PENDING"}`,
      href: `/invoices/${invoice._id}`,
    }),
    entityLimit
  );

  const customerResults = rankAndPick(
    customers,
    trimmed,
    (customer) => [customer.name, customer.phone, customer.gstNumber, customer.email],
    (customer) => {
      const searchValue = customer.name || customer.phone || "";
      return {
        id: `customer:${customer._id}`,
        category: "Customers",
        title: customer.name || "Unnamed customer",
        subtitle: [customer.phone, customer.gstNumber, customer.email]
          .filter(Boolean)
          .join(" · ") || "Customer",
        meta:
          typeof customer.outstanding === "number" && customer.outstanding > 0
            ? `Due ${formatInr(customer.outstanding)}`
            : "Customer",
        href: searchValue ? `/customers?q=${encodeURIComponent(searchValue)}` : "/customers",
        searchTargetPath: "/customers",
        searchTargetQuery: searchValue,
      };
    },
    entityLimit
  );

  const productResults = rankAndPick(
    products,
    trimmed,
    (product) => [
      product.name,
      product.sku,
      product.category,
      product.hsnCode,
      product.barcode,
    ],
    (product) => {
      const searchValue = product.name || product.sku || "";
      return {
        id: `product:${product._id}`,
        category: "Products",
        title: product.name || "Product",
        subtitle: [product.category, product.sku ? `SKU ${product.sku}` : "", product.hsnCode ? `HSN ${product.hsnCode}` : ""]
          .filter(Boolean)
          .join(" · ") || "Inventory item",
        meta: `${formatInr(product.price || 0)}${typeof product.stock === "number" ? ` · Stock ${product.stock}` : ""}`,
        href: searchValue ? `/inventory?q=${encodeURIComponent(searchValue)}` : "/inventory",
        searchTargetPath: "/inventory",
        searchTargetQuery: searchValue,
      };
    },
    entityLimit
  );

  const supplierResults = rankAndPick(
    suppliers,
    trimmed,
    (supplier) => [supplier.name, supplier.phone, supplier.gstNumber, supplier.email],
    (supplier) => {
      const searchValue = supplier.name || supplier.phone || "";
      return {
        id: `supplier:${supplier._id}`,
        category: "Suppliers",
        title: supplier.name || "Supplier",
        subtitle: [supplier.phone, supplier.gstNumber, supplier.email]
          .filter(Boolean)
          .join(" · ") || "Supplier",
        meta: "Supplier",
        href: searchValue ? `/suppliers?q=${encodeURIComponent(searchValue)}` : "/suppliers",
        searchTargetPath: "/suppliers",
        searchTargetQuery: searchValue,
      };
    },
    entityLimit
  );

  const purchaseResults = rankAndPick(
    purchases,
    trimmed,
    (purchase) => [
      purchase.billNumber,
      purchase.supplier?.name,
      purchase.supplierName,
      purchase.paymentStatus,
    ],
    (purchase) => {
      const searchValue = purchase.billNumber || purchase.supplier?.name || purchase.supplierName || "";
      return {
        id: `purchase:${purchase._id}`,
        category: "Purchases",
        title: purchase.billNumber || "Purchase Bill",
        subtitle: purchase.supplier?.name || purchase.supplierName || "Supplier",
        meta: `${formatInr(purchase.grandTotal || 0)} · ${purchase.paymentStatus || "PENDING"}`,
        href: searchValue ? `/purchases?q=${encodeURIComponent(searchValue)}` : "/purchases",
        searchTargetPath: "/purchases",
        searchTargetQuery: searchValue,
      };
    },
    entityLimit
  );

  return trimmed
    ? [
        ...invoiceResults,
        ...customerResults,
        ...productResults,
        ...supplierResults,
        ...purchaseResults,
        ...pageResults,
      ]
    : [
        ...pageResults,
        ...invoiceResults,
        ...customerResults,
      ];
}
