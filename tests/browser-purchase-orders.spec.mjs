import { test, expect } from "@playwright/test";

const button = (area, name) => area.getByRole("button", { name, exact: true });
const field = (area, label) => area.getByLabel(label, { exact: true });
const state = async (context) =>
  (await context.request.get("/api/inventory")).json();
async function setup({ context, request, page, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const stock = await context.request.post("/api/inventory", {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: (await state(context)).revision,
      action: "saveItem",
      item: {
        name: "Shim stock",
        sku: "S-01",
        unit: "ft",
        minStock: 8,
        unitCents: 120,
        initialQuantity: 1,
      },
    },
  });
  expect(stock.ok(), await stock.text()).toBeTruthy();
  await page.goto("/inventory.html#orders");
  await expect(page).toHaveTitle("Purchase orders · Orders — Building Schmidt");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Purchase orders",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Order types", exact: true })
      .getByRole("link", { name: "Purchase orders", exact: true }),
  ).toHaveAttribute("aria-current", "page");
}

async function draft(page) {
  await button(page, "New").click();
  const form = page.getByRole("dialog", { name: "New purchase order" });
  await button(form, "Add vendor").click();
  const create = page.getByRole("dialog", { name: "Add vendor" });
  await field(create, "Name").fill("Valley Tool");
  await button(create, "Save name").click();
  await expect(field(form, "Vendor").locator("option:checked")).toHaveText(
    "Valley Tool",
  );
  await field(form, "Buyer").selectOption({ label: "Wes" });
  await field(form, "Vendor reference").fill("RFQ-90");
  await field(form, "Expected date").fill("2030-01-15");
  await field(form, "Inventory item").fill("S-01");
  await field(form, "Quantity").fill("2.5");
  await expect(field(form, "Unit")).toHaveValue("ft");
  await expect(field(form, "Unit price (USD)")).toHaveValue("1.20");
  await button(form, "Add service").click();
  await field(form, "Service description").fill("Edge finish");
  await field(form, "Unit").last().fill("pcs");
  const pieces = field(form, "Quantity").last();
  await expect(pieces).toHaveAttribute("step", "1");
  await pieces.fill("1.5");
  expect(await pieces.evaluate((input) => input.validity.stepMismatch)).toBe(
    true,
  );
  await pieces.fill("1");
  await field(form, "Order notes").fill("Ship together");
  await button(form, "Save draft").click();
  await expect(button(page, "Place order")).toBeDisabled();
  await button(page, "Edit draft").click();
  const edit = page.getByRole("dialog");
  await expect(field(edit, "Expected date")).toHaveValue("2030-01-15");
  await field(edit, "Unit price (USD)").last().fill("4.20");
  await button(edit, "Save draft").click();
  await expect(button(page, "Place order")).toBeEnabled();
  await expect(page.locator(".purchase-total")).toContainText("$7.20");
  return page.locator(".purchase-title h2").innerText();
}

async function confirm(page, label) {
  await button(page, label).click();
  await button(page.getByRole("dialog"), label).click();
}

test("PO with inventory and service lines, printable record, partial and complete delivery", async ({
  context,
  request,
  page,
  baseURL,
}, testInfo) => {
  await setup({ context, request, page, baseURL });
  const number = await draft(page);
  expect((await state(context)).items[0]).toMatchObject({
    onHand: 1,
    onOrder: 0,
  });
  await confirm(page, "Place order");
  await expect(button(page, "Receive items")).toBeVisible();
  expect((await state(context)).items[0]).toMatchObject({
    onHand: 1,
    onOrder: 2.5,
  });
  await button(page, "Receive items").click();
  const receive = page.getByRole("dialog");
  await button(receive, "Record receipt").click();
  await expect(receive.getByRole("alert")).toContainText("positive quantity");
  await expect(field(receive, "Receive now").last()).toHaveAttribute(
    "step",
    "1",
  );
  const line = field(receive, "Receive now").first();
  await expect(line).toHaveAttribute("step", "0.0001");
  await line.fill("3");
  await button(receive, "Record receipt").click();
  await expect(receive).toBeVisible();
  await line.fill("0.2345");
  await field(receive, "Receipt note").fill("Internal note");
  await button(receive, "Record receipt").click();
  await expect(page.locator(".purchase-status")).toHaveText(
    "Partially received",
  );
  expect((await state(context)).items[0]).toMatchObject({
    onHand: 1.2345,
    onOrder: 2.2655,
  });
  await page.reload();
  await expect(page.locator(".purchase-history")).toContainText(
    "Internal note",
  );
  await page.screenshot({
    path: testInfo.outputPath("order.png"),
    fullPage: true,
  });
  await page.emulateMedia({ media: "print" });
  const paper = page.locator(".purchase-document");
  await expect(paper).toContainText(number);
  await expect(paper).toContainText("RFQ-90");
  await expect(paper).toContainText("Ship together");
  await expect(page.locator(".purchase-history")).toBeHidden();
  await expect(
    page.getByRole("navigation", {
      name: "Orders",
      exact: true,
      includeHidden: true,
    }),
  ).toBeHidden();
  await page.screenshot({
    path: testInfo.outputPath("print.png"),
    fullPage: true,
  });
  await page.emulateMedia({ media: "screen" });
  await button(page, "Receive items").click();
  await button(receive, "Fill remaining").click();
  await expect(line).toHaveValue("2.2655");
  await button(receive, "Record receipt").click();
  await expect(page.locator(".purchase-status")).toHaveText("Received");
  const inventory = await state(context);
  expect(inventory.items).toHaveLength(1);
  expect(inventory.items[0]).toMatchObject({ onHand: 3.5, onOrder: 0 });
  expect(inventory.orders[0].receipts).toHaveLength(2);
  await expect(button(page, "Receive items")).toHaveCount(0);
  await button(page, "Back to orders").click();
  await expect(page.getByRole("link", { name: number })).toHaveCount(0);
  await button(page, "Complete").click();
  await field(page, "Search orders").fill("Edge finish");
  await expect(page.getByRole("link", { name: number })).toBeVisible();
  await field(page, "Order status").selectOption("cancelled");
  await expect(page.getByText("No matching orders")).toBeVisible();
  await button(page, "Reset").click();
  await page.getByRole("link", { name: number }).click();
  await expect(page.locator(".purchase-title h2")).toHaveText(number);
});

test("small screen partial receipt and cancellation keep received stock", async ({
  context,
  request,
  page,
  baseURL,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await setup({ context, request, page, baseURL });
  await draft(page);
  const fits = async () => {
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll("dialog[open]")).every(
            (el) => el.scrollWidth <= el.clientWidth,
          ),
      ),
    ).toBe(true);
  };
  await button(page, "Edit draft").click();
  await fits();
  await page.screenshot({ path: testInfo.outputPath("editor-mobile.png") });
  await button(page.getByRole("dialog"), "Cancel").click();
  await confirm(page, "Place order");
  await button(page, "Receive items").click();
  const receive = page.getByRole("dialog");
  await field(receive, "Receive now").first().fill("1");
  await fits();
  await button(receive, "Record receipt").click();
  await expect(button(page, "Cancel remainder")).toBeVisible();
  await fits();
  await page.screenshot({
    path: testInfo.outputPath("partial-mobile.png"),
    fullPage: true,
  });
  await confirm(page, "Cancel remainder");
  await expect(page.locator(".purchase-status")).toHaveText("Cancelled");
  await expect(button(page, "Receive items")).toHaveCount(0);
  expect((await state(context)).items[0]).toMatchObject({
    onHand: 2,
    onOrder: 0,
  });
  await page.getByRole("link", { name: "Receiving", exact: true }).click();
  await expect(page.getByText("No deliveries pending")).toBeVisible();
});

test("reorder fills the deficit and retry after a lost receipt response posts stock once", async ({
  context,
  request,
  page,
  baseURL,
}) => {
  await setup({ context, request, page, baseURL });
  await page.goto("/inventory.html#stock");
  await button(page, "Reorder").click();
  const edit = page.getByRole("dialog", { name: "New purchase order" });
  await expect(field(edit, "Inventory item")).toHaveValue("S-01 - Shim stock");
  await expect(field(edit, "Quantity")).toHaveValue("7");
  await button(edit, "Add vendor").click();
  const create = page.getByRole("dialog", { name: "Add vendor" });
  await field(create, "Name").fill("Supply house");
  await button(create, "Save name").click();
  await expect(field(edit, "Vendor").locator("option:checked")).toHaveText(
    "Supply house",
  );
  await button(edit, "Save draft").click();
  await confirm(page, "Place order");
  await button(page, "Receive items").click();
  const receipt = page.getByRole("dialog");
  await field(receipt, "Receive now").fill("1");
  const operationIds = [];
  await page.route("**/api/inventory", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    operationIds.push(route.request().postDataJSON().operationId);
    if (operationIds.length === 1) {
      const posted = await route.fetch();
      expect(posted.ok(), await posted.text()).toBeTruthy();
      return route.abort("failed");
    }
    return route.continue();
  });
  await button(receipt, "Record receipt").click();
  await expect(receipt.getByRole("alert")).toBeVisible();
  await expect(field(receipt, "Receive now")).toHaveValue("1");
  await button(receipt, "Record receipt").click();
  await expect(receipt).toHaveCount(0);
  expect(operationIds).toHaveLength(2);
  expect(operationIds[0]).toBe(operationIds[1]);
  const inventory = await state(context);
  expect(inventory.items[0]).toMatchObject({ onHand: 2, onOrder: 6 });
  expect(inventory.orders[0].receipts).toHaveLength(1);
});

test("Receiving lists open quantities, retains partial orders and clears completed deliveries", async ({
  context,
  request,
  page,
  baseURL,
}, testInfo) => {
  await setup({ context, request, page, baseURL });
  const number = await draft(page);
  const tabs = page.getByRole("navigation", { name: "Orders", exact: true });
  const receiving = tabs.getByRole("link", { name: "Receiving", exact: true });
  const queue = page.getByRole("list", { name: "Pending deliveries" });
  const receive = page.getByRole("dialog", { name: "Receive items" });
  const empty = page.getByText("No deliveries pending");
  await receiving.click();
  await expect(empty).toBeVisible();
  await expect(button(page, "New")).toHaveCount(0);
  await page.goBack();
  await confirm(page, "Place order");
  await expect(button(page, "Receive items")).toBeVisible();
  await receiving.click();
  await expect(receiving).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/#receiving$/);
  await expect(page).toHaveTitle("Receiving · Orders — Building Schmidt");
  await expect(queue).toContainText("S-01 - Shim stock · 2.5 ft");
  await expect(queue).toContainText("Edge finish · 1");
  await expect(queue).toContainText("Valley Tool");
  await field(page, "Search deliveries").fill("missing");
  await expect(page.getByText("No matching orders")).toBeVisible();
  await field(page, "Search deliveries").fill("RFQ-90");
  await expect(queue).toContainText(number);
  await page.screenshot({
    path: testInfo.outputPath("receiving.png"),
    fullPage: true,
  });
  await queue.getByRole("link", { name: number }).click();
  await expect(page.locator(".purchase-title h2")).toHaveText(number);
  await page.goBack();
  await page.setViewportSize({ width: 320, height: 780 });
  await button(queue, "Receive items").click();
  await field(receive, "Receive now").first().fill("1.5");
  await field(receive, "Receive now").last().fill("1");
  await button(receive, "Record receipt").click();
  await expect(receive).toHaveCount(0);
  await expect(page).toHaveURL(/#receiving$/);
  await expect(queue).toContainText("Partially received");
  await expect(queue).toContainText("S-01 - Shim stock · 1 ft");
  await expect(queue).not.toContainText("Edge finish");
  await expect(field(page, "Search deliveries")).toHaveValue("RFQ-90");
  await page.evaluate(() => window.scrollTo(0, 0));
  expect((await state(context)).items[0]).toMatchObject({
    onHand: 2.5,
    onOrder: 1,
  });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
  await page.screenshot({
    path: testInfo.outputPath("receiving-mobile.png"),
    fullPage: true,
  });
  await field(page, "Order status").selectOption("ordered");
  await expect(page.getByText("No matching orders")).toBeVisible();
  await button(page, "Reset").click();
  await button(queue, "Receive items").click();
  await expect(field(receive, "Receive now")).toHaveCount(1);
  await button(receive, "Fill remaining").click();
  await button(receive, "Record receipt").click();
  await expect(empty).toBeVisible();
  await page.reload();
  await expect(empty).toBeVisible();
  const inventory = await state(context);
  expect(inventory.items).toHaveLength(1);
  expect(inventory.items[0]).toMatchObject({ onHand: 3.5, onOrder: 0 });
  expect(inventory.orders[0].receipts).toHaveLength(2);
  await tabs.getByRole("link", { name: "Orders", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Order types" })
    .getByRole("link", { name: "Purchase orders" })
    .click();
  await button(page, "Complete").click();
  await expect(page.locator(".purchase-status")).toHaveText("Received");
  await expect(
    page.getByRole("searchbox", { name: "Search orders", exact: true }),
  ).toHaveValue("");
});
