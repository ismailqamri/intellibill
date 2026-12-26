"""Run against a local frontend preview with Python Playwright and Chromium installed.

    python3 tests/purchase_payable_browser.py http://127.0.0.1:3000

All browser API requests are intercepted with synthetic data.
"""

import sys
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


def test_payable():
    base_url = sys.argv[1].rstrip("/")
    assert urlparse(base_url).hostname in {"localhost", "127.0.0.1", "::1"}
    cases = [
        ("1,970.00", "1669.52", 18, "₹1,970.04", "−₹0.04", "₹1,970.00", "₹1,869.99", 1970, 300.52),
        ("8,577.00", "8577.42", 0, "₹8,577.42", "−₹0.42", "₹8,577.00", "₹8,476.99", 8577, 0),
        ("1,971.00", "1669.52", 18, "₹1,970.04", "+₹0.96", "₹1,971.00", "₹1,870.99", 1971, 300.52),
    ]
    posts = []
    errors = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        page.set_default_timeout(8000)
        page.add_init_script("localStorage.setItem('token','browser-test-token')")
        page.on("pageerror", lambda err: errors.append(str(err)))

        def api(route):
            path = route.request.url.rsplit("/api/", 1)[-1]
            if path == "auth/me":
                route.fulfill(json={"success": True, "user": {"name": "Fixture"}})
            elif path == "suppliers":
                route.fulfill(json={"success": True, "suppliers": [{"_id": "fixture-supplier", "name": "Fixture Supplier"}]})
            elif path == "products":
                route.fulfill(json={"success": True, "products": [
                    {"_id": "fixture-tax", "name": "Taxed Fixture", "stock": 0, "gstRate": 18},
                    {"_id": "fixture-none", "name": "Untaxed Fixture", "stock": 0, "gstRate": 0},
                ]})
            elif path == "purchases" and route.request.method == "POST":
                posts.append(route.request.post_data_json)
                route.fulfill(status=201, json={"success": True})
            elif path == "purchases":
                route.fulfill(json={"success": True, "purchases": []})
            else:
                route.abort()

        page.route("**/api/**", api)
        page.goto(base_url + "/purchases")
        modal = page.locator(".purchases-modal").filter(has=page.get_by_role("heading", name="Create Purchase"))

        for index, (raw, rate, gst, before, adjustment, grand, balance, submitted, tax) in enumerate(cases):
            if index == 1:
                page.set_viewport_size({"width": 390, "height": 844})
                page.evaluate("document.documentElement.dataset.theme = 'dark'")
            page.get_by_role("button", name="New Purchase", exact=True).click()
            modal.locator("select").first.select_option("fixture-supplier")
            modal.get_by_label("Bill Number *").fill(f"BROWSER-PAYABLE-{index}")
            search = modal.get_by_role("combobox", name="Existing Product")
            search.fill("Taxed Fixture" if gst else "Untaxed Fixture")
            search.press("Enter")
            purchase_rate = modal.get_by_label("Purchase Rate", exact=True)
            purchase_rate.fill(rate)
            purchase_rate.press("Enter")

            summary = modal.locator(".purchases-summary-card")
            field = modal.get_by_role("textbox", name="Supplier Invoice Payable *")
            save = modal.get_by_role("button", name="Save Purchase")
            expect(field).to_be_visible()
            expect(field).to_be_editable()
            expect(field).to_have_value("")
            expect(field).to_have_attribute("inputmode", "decimal")
            assert field.evaluate("el => el.getBoundingClientRect().height >= 40 && parseFloat(getComputedStyle(el).borderTopWidth) > 0")
            expect(summary).to_contain_text(before)
            if index == 0:
                save.click()
                expect(field).to_be_focused()
                expect(summary.get_by_role("alert")).to_contain_text("Enter the final payable amount")
                field.fill("-1.00")
                field.press("Tab")
                expect(summary.get_by_role("alert")).to_contain_text("non-negative")
                field.fill("1970.001")
                field.press("Tab")
                expect(summary.get_by_role("alert")).to_contain_text("at most two decimal places")
                assert not posts

            field.fill(raw)
            field.press("Tab")
            expect(field).to_have_value(raw)
            expect(summary).to_contain_text(adjustment)
            expect(summary.locator(".purchases-summary-total")).to_contain_text(grand)
            summary.get_by_label("Paid Amount").fill("100.01")
            expect(summary.locator(".purchases-summary-balance")).to_contain_text(balance)
            expect(field).to_have_value(raw)
            save.click()
            expect(modal).to_have_count(0)
            assert len(posts) == index + 1
            assert posts[-1]["supplierInvoiceTotal"] == posts[-1]["grandTotal"] == submitted
            assert posts[-1]["totalTax"] == tax
            assert "roundOff" not in posts[-1]  # Server computes it from the bill, never trusts a UI value.

        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    test_payable()
    print("Supplier payable browser checks passed for all three bills, including mobile and dark theme.")
