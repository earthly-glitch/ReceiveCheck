import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { sample, pdfFor } from "../apps/api/samples";
const base = process.env.WEB_URL || "http://localhost:3000";
async function run() {
  if (process.env.DEMO !== "true" || !process.env.DEMO_PASSWORD)
    throw Error("Requires local demo");
  const browser = await chromium.launch({
    executablePath: existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(35000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("/me"))
      console.log(r.status(), r.url().split("?")[0]);
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true }).waitFor();
  async function sign(role: string) {
    await field("Company ID").fill("demo");
    await field("Email").fill(role + "@demo.local");
    await field("Password").fill(process.env.DEMO_PASSWORD!);
    await button("Sign in").click();
    await heading(role === "finance" ? "Work queue" : "Purchase orders");
  }
  async function capture(width: number) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.evaluate(() => document.fonts.ready);
    const comparison = page.locator(".compare.compact").first();
    await comparison.waitFor();
    assert(
      await comparison.evaluate((table) => {
        const headings = Array.from(table.querySelectorAll("th"));
        const first = table.querySelector(":scope > tbody > tr")!;
        return (
          headings.length === 4 &&
          headings.every((th) => {
            const box = th.getBoundingClientRect();
            return (
              box.width > 0 &&
              box.bottom <= first.getBoundingClientRect().top + 1
            );
          })
        );
      }),
      "Comparison headings must sit above the first line",
    );
    if (!process.env.NO_CAPTURE)
      await page.screenshot({ path: "docs/web-" + width + ".png" });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Page overflow at " + width,
    );
  }
  try {
    await page.goto(base);
    await sign("finance");
    console.log("Finance signed in");
    await capture(1440);
    await capture(390);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await field("Search invoices").fill("INV-4821");
    await page
      .locator("tr.entry")
      .filter({ hasText: "Green Valley Farms" })
      .first()
      .waitFor();
    await page.getByRole("link", { name: "View match" }).first().click();
    await heading("Three-way match");
    const source = await page
      .getByRole("link", { name: "Document", exact: true })
      .getAttribute("href");
    const pdf = await page.request.get(base + source);
    assert.equal(pdf.status(), 200);
    assert((await pdf.body()).toString("ascii", 0, 4) === "%PDF");
    await button("Sign out").click();
    if (process.env.CAPTURE_ONLY) return;
    await sign("purchaser");
    console.log("Purchaser signed in");
    await page.getByText("New order", { exact: true }).click();
    await page
      .locator("select[name=supplierId]")
      .selectOption({ label: "Green Valley Farms" });
    await page
      .locator("select[name=item0]")
      .selectOption({ label: "Tomatoes · kg" });
    await field("Quantity").fill("10");
    await field("Price (paise)").fill("4800");
    await field("Tax (bps)").fill("500");
    await button("Send order").click();
    console.log("Sent order");
    await page.getByRole("heading", { name: /PO-\d+/ }).waitFor();
    const id = page.url().split("/").pop()!;
    const api = page.request;
    const login = await api.post(base + "/api/login", {
      data: {
        org: "demo",
        email: "receiver@demo.local",
        password: process.env.DEMO_PASSWORD,
        mobile: true,
      },
    });
    const headers = { authorization: "Bearer " + (await login.json()).token };
    const order = (
      await (await api.get(base + "/api/orders", { headers })).json()
    ).find((o: { id: string }) => o.id === id);
    assert(order);
    const clientId = randomUUID();
    const delivery = await api.post(base + "/api/deliveries", {
      headers: { ...headers, "idempotency-key": clientId },
      data: {
        orderId: id,
        clientId,
        version: order.version,
        lines: [
          { itemId: order.lines[0].itemId, received: "10", damaged: "0" },
        ],
      },
    });
    assert.equal(delivery.status(), 200, await delivery.text());
    await button("Sign out").click();
    await sign("finance");
    console.log("Finance signed in");
    await page.getByRole("link", { name: "Upload invoice" }).click();
    await page.locator("select[name=orderId]").selectOption(id);
    const doc = sample(0).doc;
    doc.number = "E2E-" + randomUUID().slice(0, 8);
    doc.lines = [{ ...doc.lines[0], quantity: "10", net: 48000, tax: 2400 }];
    doc.total = 50400;
    doc.tax = 2400;
    await field("Invoice document").setInputFiles({
      name: "test.pdf",
      mimeType: "application/pdf",
      buffer: await pdfFor(doc),
    });
    await button("Upload invoice").click();
    console.log("Uploading");
    await heading("Check invoice fields");
    console.log("Manual review");
    for (const [name, value] of Object.entries({
      Supplier: doc.supplier,
      "Invoice number": doc.number,
      "Invoice date": doc.date,
      Currency: "INR",
      "Tax (paise)": "2400",
      "Total (paise)": "50400",
      "Supplier code": doc.lines[0].code,
      Unit: "kg",
      Quantity: "10",
      Price: "4800",
      Net: "48000",
      Tax: "2400",
    }))
      await field(name).fill(value);
    await page.getByRole("checkbox").check();
    await button("Confirm and match").click();
    await heading("Payment decision");
    if (
      await page.getByText("Probable duplicate", { exact: true }).isVisible()
    ) {
      assert(await button("Approve payment").isDisabled());
      await field("Reason for hold, dispute or override").fill(
        "Separate simulated delivery on " +
          order.number +
          " verified in automated test",
      );
    }
    await button("Approve payment").click();
    await heading("Work queue");
    await page.getByRole("link", { name: "Invoices", exact: true }).click();
    await field("Search invoices").fill(doc.number);
    await page
      .locator("tr")
      .filter({ hasText: doc.number })
      .getByText("Approved")
      .waitFor();
    assert.deepEqual(errors, []);
    console.log("Verified approval", doc.number);
  } catch (e) {
    console.log((await page.locator("body").innerText()).slice(0, 700), errors);
    await page.screenshot({ path: "browser-error.png" });
    throw e;
  } finally {
    await browser.close();
  }
}
void run();
