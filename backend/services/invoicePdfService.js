const path = require("node:path");
const { pathToFileURL } = require("node:url");
// Keep one renderer, not a second invoice layout/calculation implementation.
// Deploy the frontend renderer and its installed jspdf dependency with the backend.
async function renderSavedInvoicePdf(invoice, settings) {
    const renderer = await import(pathToFileURL(path.join(__dirname, "../../frontend/src/lib/invoicePdfRenderer.mjs")).href);
    const { blob, filename } = await renderer.createInvoicePdf(invoice, settings);
    const pdf = Buffer.from(await blob.arrayBuffer());
    if (pdf.length > 5 * 1024 * 1024 || !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")))
        throw new Error("PDF generation failed or exceeded the 5 MB delivery limit.");
    return { pdf, filename };
}
module.exports = { renderSavedInvoicePdf };
