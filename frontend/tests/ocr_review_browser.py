"""Run with python3 tests/ocr_review_browser.py http://127.0.0.1:3000 (Playwright Chromium)."""
import json
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright


def test_review(base):
    assert urlparse(base).hostname in {"127.0.0.1", "localhost"}
    backend = Path(__file__).resolve().parents[2] / "backend"
    text = (backend / "tests/ocrReference.txt").read_text()
    bill = json.loads(subprocess.check_output([
        "node", "-e", 'console.log(JSON.stringify(require("./services/ocrService").parseInvoiceText(process.argv[1])))', text
    ], cwd=backend))
    bill.update(supplier={"name": "Synthetic supplier"}, invoiceNumber="TEST-01", invoiceDate="2026-07-18")
    posts = []

    def api(route):
        path = route.request.url.split("/api/")[-1]
        if path == "purchases/ocr":
            route.fulfill(json=dict(success=True, file={"url": "/uploads/test.pdf"}, extracted=bill,
                                    rawText=text, matchedItems=bill["items"]))
        elif path == "purchases/confirm-ocr":
            posts.append(route.request.post_data_json)
            route.fulfill(json={"success": True})
        else:
            route.fulfill(json=dict(success=True, purchases=[], suppliers=[], products=[], user={"name": "Test"}))

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1500, "height": 950})
        page.set_default_timeout(6000)
        page.add_init_script("localStorage.setItem('token','synthetic')")
        page.route("**/api/**", api)
        page.goto(base + "/purchases")
        page.locator(".purchases-ocr-btn").click()
        page.locator('.purchases-ocr-modal input[type=file]').set_input_files(
            {"name": "test.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-test"})
        page.get_by_text("Scan & Extract Bill").click()
        expect(page.locator(".ocr-review-lines tbody tr")).to_have_count(3)
        assert page.get_by_text("View Uploaded Bill").get_attribute("href").endswith("/uploads/test.pdf")
        assert text.strip() in page.locator(".ocr-review-container pre").text_content()
        field = lambda name: page.get_by_label(name, exact=True)
        expect(field("Description 1")).to_have_value("SAIF OH003 100X19X19mm HALF Satin Steel")
        for index, row in enumerate(bill["items"], 1):
            for label, key in [("Quantity", "quantity"), ("Unit", "unit"), ("Unit rate (₹)", "rate"),
                               ("Disc. %", "discountPercent"), ("Amount (₹)", "amount"), ("GST %", "gstRate")]:
                expect(field(f"{label} {index}")).to_have_value(str(row[key]))
        confirm = page.get_by_text("Confirm & Add Purchase")
        expect(confirm).to_be_enabled()
        expect(page.locator(".ocr-grand-total-value")).to_have_text("₹1970.00")
        page.set_viewport_size({"width": 390, "height": 844})
        wrap = page.get_by_role("region", name="Invoice lines")
        assert wrap.evaluate("e => e.scrollWidth > e.clientWidth && e.clientWidth < 390")
        assert page.locator(".ocr-review-container").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
        field("Quantity 1").fill("")
        expect(confirm).to_be_disabled()
        field("Quantity 1").fill("4")
        field("Unit rate (₹) 1").fill("995.52")
        expect(confirm).to_be_disabled()
        field("Unit rate (₹) 1").fill("488")
        field("Amount (₹) 1").fill("995.51")
        expect(confirm).to_be_disabled()
        field("Amount (₹) 1").fill("995.52")
        field("Round off").fill("0.96")
        expect(confirm).to_be_disabled()
        field("Final payable").fill("1971")
        expect(confirm).to_be_enabled()
        assert not posts
        confirm.click()
        expect(confirm).to_have_count(0)
        assert len(posts) == 1
        line = posts[0]["items"][0]
        assert [line["discountAmount"], line["rate"], line["quantity"], line["purchaseUnit"]] == [956.48, 488, 4, "Nos"]
        assert [posts[0][key] for key in ["taxableAmount", "cgst", "sgst", "roundOff", "grandTotal"]] == [1669.52, 150.26, 150.26, 0.96, 1971]
        browser.close()


if __name__ == "__main__":
    test_review(sys.argv[1].rstrip("/"))
    print("OCR review passed")
