import { test, expect } from "@playwright/test";

const button = (ctx, name) => ctx.getByRole("button", { name, exact: true });
const field = (ctx, name) => ctx.getByLabel(name, { exact: true });
const endpoint = "/api/inventory";
const url = "/inventory.html#customer-orders";
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

test("outbound orders reserve, ship and issue once and share one inventory balance", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  page.on("pageerror", (e) => {
    throw e;
  });
  const read = async (suffix = "") =>
    (await context.request.get(endpoint + suffix)).json();
  const save = async (data) => {
    const result = await context.request.post(endpoint, {
      headers: { origin: baseURL },
      data: {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const created = await save({
    action: "saveItem",
    item: {
      sku: "PT-32",
      name: "Clamping plate",
      unit: "pcs",
      initialQuantity: 10,
      location: "A",
    },
  });
  await save({
    action: "transferStock",
    itemId: created.itemId,
    fromLocation: "A",
    toLocation: "B",
    quantity: 3,
  });
  await page.goto(url);
  await field(page, "Customer").fill("Maple Tools");
  await field(page, "Reference").fill("SO-309");
  await field(page, "Qty").fill("8");
  await expect(page.locator(".customer-impact")).toContainText("10 → 2");
  await button(page, "Record order").click();
  const owner = page.locator(".customer-entry").filter({ hasText: "SO-309" });
  await expect(owner.locator("summary")).toContainText("Reserved");
  const held = await read();
  expect(held.items[0]).toMatchObject({
    onHand: 10,
    reserved: 8,
    available: 2,
    projected: 2,
  });
  expect(held.orders).toEqual([]);
  const brief = await read("?view=stock");
  expect(brief.items[0].available).toBe(2);
  expect(JSON.stringify(brief)).not.toContain("Maple Tools");
  await owner
    .getByRole("combobox", { name: "From location" })
    .selectOption({ label: "B · 3 pcs" });
  await expect(field(owner, "Ship qty")).toHaveValue("3");
  await button(owner, "Ship order").click();
  await expect(owner.locator("summary")).toContainText("Partial");
  expect((await read()).items[0]).toMatchObject({
    onHand: 7,
    reserved: 5,
    available: 2,
    projected: 2,
  });
  await page.reload();
  await button(page, "New order").click();
  await page.getByRole("combobox", { name: "Source" }).selectOption("internal");
  await field(page, "Requested by").fill("Assembly");
  await field(page, "Reference").fill("REQ-20");
  await field(page, "Qty").fill("4");
  await expect(page.locator(".customer-prediction")).toContainText(
    "Backorder 2",
  );
  await page.setViewportSize({ width: 320, height: 760 });
  await fits(page);
  await button(page, "Record order").click();
  const requestRow = page
    .locator(".customer-entry")
    .filter({ hasText: "REQ-20" });
  await expect(requestRow.locator("summary")).toContainText("Backordered");
  await expect(field(requestRow, "Issue qty")).toHaveValue("2");
  await fits(page);
  await button(requestRow, "Issue stock").click();
  await expect(requestRow).toContainText("Waiting for stock");
  await owner.locator("summary").click();
  await button(owner, "Cancel remaining quantity").click();
  await button(owner, "Confirm cancellation").click();
  await expect(owner.locator("summary")).toContainText("Cancelled");
  await expect(requestRow.locator("summary")).toContainText("Partial");
  await requestRow.locator("summary").click();
  await button(requestRow, "Issue stock").click();
  await expect(requestRow.locator("summary")).toContainText("Issued");
  const finished = await read();
  expect(finished.items[0]).toMatchObject({
    onHand: 3,
    reserved: 0,
    available: 3,
    projected: 3,
  });
  expect(finished.customerOrders).toHaveLength(2);
  expect(
    finished.movements.filter((m) => m.customerOrderId).map((m) => m.delta),
  ).toEqual([-3, -2, -2]);
  await page.reload();
  await expect(owner.locator("summary")).toContainText("Cancelled");
  await expect(requestRow.locator("summary")).toContainText("Issued");
  await fits(page);
});
