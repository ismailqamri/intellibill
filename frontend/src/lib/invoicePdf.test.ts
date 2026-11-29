import assert from "node:assert/strict";
import test from "node:test";
import {createInvoicePdf} from "./invoicePdf.ts";
import {createInvoicePdf as sharedRenderer} from "./invoicePdfRenderer.mjs";
const invoice={invoiceNumber:"PARITY-1",customer:{name:"PDF Test Buyer",gstNumber:"29AAAAA0000A1Z5"},items:[{productName:"Soap",hsnCode:"1234",quantity:1,rate:30,gstRate:5,amount:30}],taxableAmount:28.57,cgst:.72,sgst:.71,totalTax:1.43,grandTotal:30};
function normalized(pdf:string){return pdf.replace(/\/ID \[[^\]]+\]/g,"/ID [NORMALIZED]").replace(/\/CreationDate \([^)]*\)/g,"/CreationDate (NORMALIZED)");}
test("browser wrapper and shared server renderer produce the same invoice PDF",async()=>{
 const browser=createInvoicePdf(invoice,{companyName:"PDF Test Seller"});
 const server=sharedRenderer(invoice,{companyName:"PDF Test Seller"});
 assert.equal(browser.filename,server.filename);
 const left=Buffer.from(await browser.blob.arrayBuffer()).toString("latin1");
 const right=Buffer.from(await server.blob.arrayBuffer()).toString("latin1");
 assert.ok(left.startsWith("%PDF-"));assert.ok(left.includes("PDF Test Buyer"));
 assert.equal(normalized(left),normalized(right));
});
