import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {createInvoicePdf} from "./invoicePdf.ts";
import {createInvoicePdf as sharedRenderer} from "./invoicePdfRenderer.mjs";
const invoice={invoiceNumber:"PARITY-1",customer:{name:"PDF Test Buyer",gstNumber:"29AAAAA0000A1Z5"},items:[{productName:"Soap",hsnCode:"1234",quantity:1,rate:30,gstRate:5,amount:30}],taxableAmount:28.57,cgst:.72,sgst:.71,totalTax:1.43,grandTotal:30};
function normalized(pdf:string){return pdf.replace(/\/ID \[[^\]]+\]/g,"/ID [NORMALIZED]").replace(/\/CreationDate \([^)]*\)/g,"/CreationDate (NORMALIZED)");}
function samplePngDataUrl(){
 const crcTable=new Uint32Array(256).map((_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c;});
 const crc=(b:Buffer)=>{let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
 const chunk=(t:string,d:Buffer)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const tb=Buffer.from(t);const cb=Buffer.alloc(4);cb.writeUInt32BE(crc(Buffer.concat([tb,d])));return Buffer.concat([l,tb,d,cb]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
 const idat=zlib.deflateSync(Buffer.from([0,255,0,0,0,255,0]));
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",idat),chunk("IEND",Buffer.alloc(0))]);
 return `data:image/png;base64,${png.toString("base64")}`;
}
test("browser wrapper and shared server renderer produce the same invoice PDF",async()=>{
 const browser=await createInvoicePdf(invoice,{companyName:"PDF Test Seller"});
 const server=await sharedRenderer(invoice,{companyName:"PDF Test Seller"});
 assert.equal(browser.filename,server.filename);
 const left=Buffer.from(await browser.blob.arrayBuffer()).toString("latin1");
 const right=Buffer.from(await server.blob.arrayBuffer()).toString("latin1");
 assert.ok(left.startsWith("%PDF-"));assert.ok(left.includes("PDF Test Buyer"));
 assert.equal(normalized(left),normalized(right));
});
test("embeds company logoUrl image in PDF header and falls back cleanly on invalid URLs",async()=>{
 const withLogo=await createInvoicePdf(invoice,{companyName:"Logo Seller Co",address:"123 Market Street, Mumbai",logoUrl:samplePngDataUrl()});
 const withLogoBytes=Buffer.from(await withLogo.blob.arrayBuffer()).toString("latin1");
 assert.ok(withLogoBytes.startsWith("%PDF-"));
 assert.ok(withLogoBytes.includes("/Subtype /Image"));
 const withBadLogo=await createInvoicePdf(invoice,{companyName:"Fallback Seller Co",logoUrl:"not-a-valid-logo-url"});
 const withBadLogoBytes=Buffer.from(await withBadLogo.blob.arrayBuffer()).toString("latin1");
 assert.ok(withBadLogoBytes.startsWith("%PDF-"));
 assert.ok(!withBadLogoBytes.includes("/Subtype /Image"));
 assert.ok(withBadLogoBytes.includes("Fallback Seller Co"));
});
