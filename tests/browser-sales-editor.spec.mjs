import { test, expect } from "@playwright/test";

const btn = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function begin({ page, context, request, baseURL }, withStock) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get("/api/inventory")).json();
  if (withStock) {
    const response = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        action: "saveItem",
        item: {
          sku: "A1",
          name: "Linear slide",
          unit: "pcs",
          initialQuantity: 5,
          unitCents: 700,
          sellCents: 1260,
          leadDays: 5,
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/inventory.html#quotes");
  await page.getByRole("link", { name: "New quote", exact: true }).click();
  await field(page, "Customer").fill("Sample Tool & Machine");
  return read;
}
test("Mixed quote shares stock, restores saved lines and releases estimates on removal", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  const rows = page.locator("details.sale-entry");
  const custom = rows.nth(0),
    shelf = rows.nth(1),
    service = rows.nth(2);
  await expect(custom.locator(".sale-metrics")).toContainText("$10.00");
  await field(custom, "Quantity").fill("4");
  await field(custom, "Approval group").fill("Design");
  await btn(custom, "Duplicate").click();
  await field(shelf, "Line type").selectOption("stock");
  await expect(field(shelf, "Unit price ($)")).toHaveValue("12.6");
  await field(shelf, "Approval group").fill("");
  await field(shelf, "Quantity").fill("3");
  await field(shelf, "Unit price ($)").fill("12.50");
  await expect(shelf.locator(".sale-stock")).toContainText("From stock1");
  await expect(shelf.locator(".sale-stock")).toContainText("To buy2");
  await expect(shelf.locator(".sale-choice").nth(1)).toContainText(
    "5 workdays",
  );
  await field(shelf, "Priority 1").check();
  await expect(field(custom, "Standard")).toBeChecked();
  await btn(page, "Add line").click();
  await field(service, "Line type").selectOption("service");
  await field(service, "Description").fill("Fixture design");
  await field(service, "Unit price ($)").fill("145");
  await field(service, "Lead time (workdays)").fill("7");
  await field(service, "Approval group").fill("Design");
  await field(service, "Cost for all units ($)").fill("100");
  await expect(service.locator(".sale-metrics")).toContainText("7 workdays");
  await expect(page.locator(".sale-metrics").last()).toContainText("$222.50");
  await page.setViewportSize({ width: 360, height: 780 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(service.locator("summary").first()).toContainText(
    "Fixture design",
  );
  await shelf.locator("summary").first().click();
  await expect(field(shelf, "Unit price ($)")).toHaveValue("12.5");
  await expect(field(shelf, "Priority 1")).toBeChecked();
  const state = await read();
  expect(state.items[0]).toMatchObject({
    onHand: 5,
    reserved: 0,
    sellCents: 1260,
  });
  expect(state.quotes[0].lines).toMatchObject([
    { kind: "custom", quantity: 4, totalCents: 4000, group: "Design" },
    {
      kind: "stock",
      quantity: 3,
      totalCents: 3750,
      fromStock: 1,
      days: 5,
      group: "",
    },
    {
      kind: "service",
      quantity: 1,
      totalCents: 14500,
      days: 7,
      group: "Design",
      costCents: 10000,
    },
  ]);
  await btn(custom, "Remove").click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".sale-stock")).toContainText(
    "From stock3",
  );
  await expect(rows.first().locator("summary").first()).toContainText(
    "Ready now",
  );
  await btn(page, "Undo").click();
  await expect(rows).toHaveCount(3);
  await expect(shelf.locator(".sale-stock")).toContainText("From stock1");
});
test("Standalone work can be quoted without an inventory item", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, false);
  await expect(field(page, "Line type")).toHaveValue("service");
  await field(page, "Description").fill("Drawing review");
  await field(page, "Unit price ($)").fill("80");
  await field(page, "Lead time (workdays)").fill("2");
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  const state = await read();
  expect(state.items).toHaveLength(0);
  expect(state.quotes[0].lines[0]).toMatchObject({
    kind: "service",
    days: 2,
    totalCents: 8000,
  });
});
