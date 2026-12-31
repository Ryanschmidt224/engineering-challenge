import { test, expect } from "@playwright/test";
import { finishDate } from "../assets/quote-model.js";

test("Ship / Invoice follows each partial shipment through issuance and payment", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.slow();
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const read = async () => (await context.request.get("/api/inventory")).json();
  const write = async (data) => {
    const response = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: (await read()).revision,
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "SK-24",
      name: "Fixture plate",
      unit: "pcs",
      initialQuantity: 4,
      unitCents: 6000,
      leadDays: 5,
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const dueDate = finishDate(today, 14);
  const { quoteId } = await write({
    action: "saveQuote",
    quote: {
      valid: finishDate(today, 30),
      requested: dueDate,
      customer: "Sample Tooling",
      stockId: itemId,
      quantity: 2,
      priority: "standard",
      material: 10,
      setup: 15,
      cycle: 20,
      rate: 85,
      service: 0,
      extra: 0,
      margin: 30,
    },
  });
  await write({ action: "sendQuote", quoteId });
  const { quotes } = await write({
    action: "acceptQuote",
    quoteId,
    reference: "PO-14",
  });
  await write({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: quotes[0].ready,
    reviewedStock: 2,
  });
  const area = page.locator("#stock");
  const click = (role, name) =>
    area.getByRole(role, { name, exact: true }).click();
  const fits = async () =>
    expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(1);
  await page.goto("/inventory.html#ready-to-ship");
  await expect(area).toContainText("2 pcs ready");
  await click("link", "Review shipment");
  await expect(page).toHaveURL(/orderTab=shipping#ready-to-ship/);
  await area.getByLabel("Ship qty").fill("1");
  await click("button", "Ship order");
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "INV-1001",
  );
  await click("button", "Mark issued");
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "Issued",
  );
  await click("link", "Back to Ready to ship");
  await expect(area).toContainText("1 pc ready");
  await click("link", "Review shipment");
  await click("button", "Ship order");
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "INV-1002",
  );
  const section = page.locator('[data-section-nav="shipping"]');
  const show = async (name) => {
    const link = section.getByRole("link", { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Ship / Invoice" }),
    ).toHaveAttribute("aria-current", "page");
  };
  await show("Shipping");
  await area.getByRole("link", { name: /Shipped/ }).click();
  await expect(area.locator("tbody tr")).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 820 });
  await fits();
  await show("Outstanding payments");
  await expect(area).toContainText("INV-1001");
  await expect(area).not.toContainText("INV-1002");
  await fits();
  await click("link", "View invoice");
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "INV-1001",
  );
  await fits();
  await click("button", "Mark paid");
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "Paid",
  );
  await click("link", "Back to Outstanding payments");
  await expect(area).toContainText("No outstanding payments.");
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Resources" }).click();
  await page
    .getByRole("dialog", { name: "Resources" })
    .locator('a[href="/inventory.html#shipping"]')
    .click();
  await expect(area.locator(".workflow-board")).toBeVisible();
  await area.getByRole("link", { name: /Draft invoices/ }).click();
  await expect(page).toHaveURL(/stage=draft#invoices/);
  await expect(area.getByRole("button", { name: "Draft (1)" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(area.locator("tbody")).toContainText("INV-1002");
  await expect(area.locator("tbody")).not.toContainText("INV-1001");
  await fits();
  expect((await read()).invoices.map((i) => i.stage)).toEqual([
    "paid",
    "draft",
  ]);
  await page.goto("/inventory.html#quotes");
  const bills = area.getByRole("tab", { name: "Invoices awaiting action" });
  await expect(bills).toHaveAccessibleDescription("1 open");
  await bills.click();
  const active = area.getByRole("tabpanel");
  await expect(active.getByRole("link", { name: /INV-1002/ })).toBeVisible();
  await expect(active).not.toContainText("INV-1001");
  await active.getByRole("link", { name: /INV-1002/ }).click();
  await expect(page).toHaveURL(/orderTab=invoices&invoice=.+#invoices$/);
  await expect(area.locator(".sale-panel[open] > summary")).toContainText(
    "INV-1002",
  );
  await fits();
  expect(errors).toEqual([]);
});

test("disabled shipping bookmarks never load the sales ledger", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.slow();
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const reads = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/inventory") reads.push(req.url());
  });
  for (const tab of [
    "shipping",
    "ready-to-ship",
    "shipments",
    "invoices",
    "payments",
  ]) {
    await page.goto("/inventory.html?bookmark=" + tab + "#" + tab);
    await expect(page.locator("#inventory-hidden")).toBeVisible();
    await expect(page.locator('[data-section-nav="shipping"]')).toBeHidden();
    expect(reads).toEqual([]);
  }
});

test("moving from the work queue to orders or shipping replaces the limited production snapshot", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.slow();
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const reads = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    const { pathname, search } = new URL(req.url());
    if (pathname === "/api/inventory") reads.push(search);
  });
  for (const [target, selector] of [
    ["order-overview", ".workflow-board"],
    ["internal-orders", ".customer-order-editor"],
    ["orders", ".purchase-toolbar"],
    ["receiving", ".receiving-list"],
    ["shipping", ".workflow-board"],
  ]) {
    // Force a fresh production read for each case, then change just the hash.
    const path = "/inventory.html?case=" + target + "#";
    const start =
      target === "order-overview" ? "manufacturing" : "production-overview";
    reads.length = 0;
    await page.goto(path + start);
    await expect(
      page.locator(
        start === "manufacturing" ? ".shop-page" : ".workflow-board",
      ),
    ).toBeVisible();
    expect(reads).toEqual(["?view=workflow"]);
    await page.goto(path + target);
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", {
          name: target === "shipping" ? "Ship / Invoice" : "Quotes & Orders",
          exact: true,
        }),
    ).toHaveAttribute("aria-current", "page");
    if (selector !== ".workflow-board") {
      await expect(
        page.locator('[data-section-nav] [data-destination="' + target + '"]'),
      ).toHaveAttribute("aria-current", "page");
    }
    await expect(page.locator(selector)).toBeVisible();
    expect(reads).toEqual(["?view=workflow", ""]);
    await expect(page.locator("#inventory-error")).toBeEmpty();
  }
  expect(errors).toEqual([]);
});
