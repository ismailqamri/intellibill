import type { PdfInvoice, PdfCompanySettings } from "./invoicePdf";
export function createInvoicePdf(invoice: PdfInvoice, settings: PdfCompanySettings): Promise<{ blob: Blob; filename: string }>;
