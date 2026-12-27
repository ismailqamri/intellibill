import type { PdfInvoice, PdfCompanySettings } from "./invoicePdf";
export function createInvoicePdf(invoice: PdfInvoice, settings: PdfCompanySettings): { blob: Blob; filename: string };
