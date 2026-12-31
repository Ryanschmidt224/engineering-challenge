import { test, expect } from "@playwright/test";
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function setup({ page, context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get("/api/inventory")).json();
  const write = async (data) => {
    const response = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "A1",
      name: "Linear slide assembly",
      unit: "pcs",
      initialQuantity: 5,
      unitCents: 13800,
      leadDays: 5,
    },
  });
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/inventory.html#quotes");
  await page.getByRole("link", { name: "New", exact: true }).click();
  await expect(page.locator(".sale-choice")).toHaveCount(5);
  await field(page, "Customer").fill("Sample Tool & Machine");
  await field(page, "Quantity").fill("4");
  await field(page, "Shop rate ($/hr)").fill("96");
  await field(page, "Setup (min/batch)").fill("90");
  await field(page, "Shop time (min/unit)").fill("60");
  await field(page, "Outside work ($/unit)").fill("24");
  return { itemId, write, read };
}
const fits = async (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
test("Quote, review, reserve, ship, invoice, then compare actual profit", async ({
  page,
  context,
  request,
  baseURL,
}, testInfo) => {
  const { read } = await setup({ page, context, request, baseURL });
  await expect(page.locator(".sale-metrics")).toContainText("$1,680.00");
  await page.screenshot({
    path: testInfo.outputPath("sales-editor.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await fits(page);
  await btn(page, "Customer preview").click();
  const paper = page.locator(".sale-paper");
  await expect(paper).toContainText("$1,680.00");
  await expect(paper).not.toContainText(/cost|margin|stock|supplier|1,176/i);
  await fits(page);
  // Inspect the exact print-only document without opening an OS print dialog.
  await page.evaluate(() => {
    window.print = () => {};
  });
  await btn(page, "Print / PDF").click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("body > .sale-print")).toContainText("$1,680.00");
  await expect(page.locator("main")).toBeHidden();
  await expect(page.locator("header[data-site-header]")).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(page.locator("body > .sale-print")).toHaveCount(0);
  await btn(page, "Mark as sent").click();
  await btn(page, "New revision").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev B" }),
  ).toBeVisible();
  await btn(page, "Customer preview").click();
  await btn(page, "Mark as sent").click();
  await field(page, "Customer PO or reference").fill("PO-564");
  await btn(page, "Mark accepted").click();
  await expect(btn(page, "Confirm order")).toBeVisible();
  expect((await read()).customerOrders).toHaveLength(0);
  await fits(page);
  await btn(page, "Confirm order").click();
  await expect(page).toHaveURL(/customerOrder=.*#customer-orders/);
  const row = page.locator(".customer-entry").filter({ hasText: "PO-564" });
  await expect(row).toContainText("Q-1001 · Rev B");
  await expect(row).toHaveAttribute("open", "");
  expect((await read()).items[0]).toMatchObject({ reserved: 4, onHand: 5 });
  await fits(page);
  await row.getByRole("tab", { name: "Shipping", exact: true }).click();
  await btn(row, "Ship order").click();
  const invoice = page
    .locator(".sale-box details")
    .filter({ hasText: "INV-1001" });
  await invoice.locator("summary").click();
  await expect(invoice.locator(".sale-paper")).toContainText("PO-564");
  // Browser-menu printing must isolate the invoice too. The quote and the
  // invoice can have the same total, so verify the exact document number.
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  const printable = page.locator("body > .sale-print");
  await expect(printable).toHaveCount(1);
  await expect(printable).toContainText("INV-1001");
  await expect(printable).not.toContainText(
    /Order progress|cost|margin|reserved/i,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await fits(page);
  await btn(invoice, "Mark issued").click();
  await expect(invoice.locator("summary")).toContainText("Issued");
  await invoice.locator("summary").click();
  await btn(invoice, "Mark paid").click();
  await field(row, "Total actual cost ($)").fill("1200");
  await btn(row, "Close sale").click();
  await expect(row).toContainText("Sale closed");
  await page.reload();
  await row.getByText("Sale closed · Review margin").click();
  await expect(row).toContainText("$480.00");
  const state = await read();
  expect(state.items[0].onHand).toBe(1);
  expect(state.invoices).toHaveLength(1);
  expect(state.invoices[0].stage).toBe("paid");
  expect(state.quotes.map((q) => q.stage).sort()).toEqual([
    "accepted",
    "superseded",
  ]);
});
test("A sale between quote and acceptance requires schedule review without repricing", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { itemId, write, read } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  await btn(page, "Customer preview").click();
  await btn(page, "Mark as sent").click();
  await expect(btn(page, "Mark accepted")).toBeVisible();
  await write({
    action: "recordCustomerOrder",
    source: "customer",
    name: "Other customer",
    reference: "PO-112",
    stockId: itemId,
    quantity: 4,
  });
  await page.reload();
  await field(page, "Customer PO or reference").fill("PO-565");
  await btn(page, "Mark accepted").click();
  await expect(page.locator(".sale-metrics")).toContainText("1 of 4");
  await expect(page.locator(".sale-paper")).toContainText("$1,680.00");
  await btn(page, "Confirm order").click();
  expect((await read()).customerOrders).toHaveLength(1);
  await page.getByRole("checkbox", { name: /reconfirmed/ }).check();
  await btn(page, "Confirm order").click();
  await expect(
    page.locator(".customer-entry").filter({ hasText: "PO-565" }),
  ).toContainText("Q-1001");
  expect((await read()).items[0].reserved).toBe(5);
  await page.goto("/inventory.html#quotes");
  await expect(page.locator(".sale-row")).toHaveCount(0);
  await btn(page, "Complete").click();
  await expect(page.locator(".sale-row")).toContainText("Ordered");
  await page.reload();
  await expect(page.locator(".sale-row")).toContainText("Q-1001");
});
