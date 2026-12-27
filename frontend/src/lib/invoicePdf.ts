import { createInvoicePdf as renderInvoicePdf } from "./invoicePdfRenderer.mjs";

type InvoiceCustomer = {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  gstNumber?: string;
  state?: string;
};

export type PdfInvoiceItem = {
  productName?: string;
  hsnCode?: string;
  quantity?: number;
  rate?: number;
  gstRate?: number;
  amount?: number;
};

export type PdfInvoice = {
  invoiceNumber?: string;
  invoiceDate?: string;
  createdAt?: string;
  customer?: InvoiceCustomer | null;
  customerName?: string;
  customerPhone?: string;
  items?: PdfInvoiceItem[];
  taxableAmount?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  totalTax?: number;
  grandTotal?: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  payments?: Array<{ method?: string; amount?: number; reference?: string }>;
  dueDate?: string;
  notes?: string;
};

export type PdfCompanySettings = {
  companyName?: string;
  logoUrl?: string;
  address?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  gstNumber?: string;
  stateName?: string;
  stateCode?: string;
  bankName?: string;
  accountHolderName?: string;
  accountNumber?: string;
  branch?: string;
  ifscCode?: string;
  upiId?: string;
  declaration?: string;
  jurisdiction?: string;
  authorizedSignatoryName?: string;
  termsAndConditions?: string;
};

export function createInvoicePdf(invoice: PdfInvoice, settings: PdfCompanySettings) {
  return renderInvoicePdf(invoice, settings);
}

export async function openInvoicePdf(invoice: PdfInvoice, settings: PdfCompanySettings, targetWindow?: Window | null) {
  const opened = targetWindow || window.open("", "_blank");

  if (!opened) {
    throw new Error("The browser blocked the PDF tab. Please allow pop-ups for this site and try again.");
  }

  opened.opener = null;
  try {
    const { blob, filename } = await createInvoicePdf(invoice, settings);
    const url = URL.createObjectURL(blob);
    try {
      opened.document.title = filename;
    } catch {
      // The PDF still opens even when the browser does not allow setting the tab title.
    }
    opened.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    if (!targetWindow) {
      opened.close();
    }
    throw error;
  }
}
