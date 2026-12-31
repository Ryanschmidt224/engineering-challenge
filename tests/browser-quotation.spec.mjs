import { test, expect } from "@playwright/test";
import { finishDate } from "../assets/quote-model.js";

const button = (p, name) => p.getByRole("button", { name, exact: true });
test("A customer can approve some lines now, deliver a service, and approve the balance later", async ({
  page,
  browser,
  baseURL,
  context,
  request,
}, testInfo) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get("/api/inventory")).json();
  const write = async (body) => {
    const r = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        ...body,
        operationId: crypto.randomUUID(),
        expectedRevision: (await read()).revision,
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "A1",
      name: "Slide",
      unit: "pcs",
      unitCents: 765,
      sellCents: 1300,
      leadDays: 5,
      initialQuantity: 5,
    },
  });
  const catalog = {
    kind: "stock",
    quantity: 4,
    stockId: itemId,
    fixedCents: 1300,
  };
  const today = new Date().toISOString().slice(0, 10);
  const { quoteId } = await write({
    action: "saveQuote",
    date: today,
    quote: {
      customer: "Sample machine shop",
      valid: finishDate(today, 16),
      lines: [
        catalog,
        { ...catalog, quantity: 3, fixedCents: 1800, group: "Set" },
        {
          kind: "service",
          description: "Fixture design",
          unit: "hr",
          quantity: 2,
          fixedCents: 3500,
          leadDays: 3,
          group: "set",
        },
      ],
    },
  });
  await write({ action: "sendQuote", quoteId, date: today });
  await page.goto("/inventory.html?quote=" + quoteId + "#quotes");
  await button(page, "Create approval link").click();
  const addr = page.getByLabel("Customer approval link");
  await expect(addr).toBeVisible();
  const link = await addr.inputValue();
  const visitor = await browser.newContext({
    viewport: { width: 360, height: 780 },
  });
  try {
    const customer = await visitor.newPage();
    customer.on("pageerror", (e) => {
      throw e;
    });
    await customer.goto(link);
    const paper = customer.locator(".sale-paper");
    await expect(paper).toContainText("$176.00");
    await expect(paper).not.toContainText(
      /7\.65|supplier|margin|reserved|material cost/i,
    );
    expect(new URL(customer.url()).hash).toBe("");
    await expect(customer.getByLabel("Line 2 decision")).toBeVisible();
    await customer.getByLabel("Line 2 decision").selectOption("accepted");
    await expect(customer.getByLabel("Line 3 decision")).toHaveValue(
      "accepted",
    );
    await expect(customer.getByText("Approving 2 · $124.00")).toBeVisible();
    await customer.getByLabel("Your name").fill("Sample buyer");
    await customer.getByLabel("PO or reference").fill("PO-XYZ");
    await customer.screenshot({
      path: testInfo.outputPath("selection.png"),
      fullPage: true,
    });
    expect(
      await customer.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await button(customer, "Submit response").click();
    await expect(
      customer.getByRole("heading", { name: "Response recorded" }),
    ).toBeVisible();
    await expect(customer.getByLabel("Line 1 decision")).toBeVisible();
    await page.reload();
    await expect(page.getByText("3 of 3", { exact: true })).toBeVisible();
    expect((await read()).items[0].reserved).toBe(0);
    await button(page, "Confirm order").click();
    await expect(page).toHaveURL(/customerOrder=.*#customer-orders/);
    const rows = page.locator(".customer-entry");
    await expect(rows).toHaveCount(2);
    expect((await read()).items[0].reserved).toBe(3);
    await page.getByRole("tab", { name: "Invoices", exact: true }).click();
    await page.getByRole("link", { name: "Line 3 · Fixture design" }).click();
    await page.getByRole("tab", { name: "Delivery", exact: true }).click();
    await expect(button(page, "Record delivery")).toBeVisible();
    await button(page, "Record delivery").click();
    const invoice = page
      .locator(".sale-box details")
      .filter({ hasText: "INV-1001" });
    await invoice.locator("summary").click();
    await expect(invoice.locator(".sale-paper")).toContainText("$70.00");
    await expect(invoice.locator(".sale-paper")).not.toContainText("Slide");
    expect((await read()).items[0].onHand).toBe(5);
    await button(customer, "Approve all pending").click();
    await customer.getByLabel("Your name").fill("Sample buyer");
    await customer.getByLabel("PO or reference").fill("PO-XYZ");
    await button(customer, "Submit response").click();
    await expect(customer.getByText(/All lines have a response/)).toBeVisible();
    await page.goto("/inventory.html?quote=" + quoteId + "#quotes");
    await expect(page.getByText("2 of 4", { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: /reconfirmed/ }).check();
    await button(page, "Confirm order").click();
    await expect(button(page, "In process")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows).toHaveCount(2);
    await button(page, "Complete").click();
    await expect(rows).toHaveCount(1);
    await expect(rows.locator("summary")).toContainText("Fixture design");
    const final = await read();
    expect(final.items[0].reserved).toBe(5);
    expect(final.customerOrders.map((r) => r.quoteLineNo).sort()).toEqual([
      1, 2, 3,
    ]);
  } finally {
    await visitor.close();
  }
});
