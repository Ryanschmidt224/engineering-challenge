import { test, expect } from "@playwright/test";

const button = (ctx, name) => ctx.getByRole("button", { name, exact: true });
const field = (ctx, name) => ctx.getByLabel(name, { exact: true });
const tab = (page, name) =>
  page.getByRole("link", { name: name + " orders", exact: true });
const endpoint = "/api/inventory";
const url = "/inventory.html#customer-orders";
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function fixture({ page, context, request, baseURL }) {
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
  return { read, save };
}
test("customer and internal tabs reserve, ship and issue against the same stock balance", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, save } = await fixture({ page, context, request, baseURL });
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
  await button(page, "New").click();
  await expect(tab(page, "Customer")).toHaveAttribute("aria-current", "page");
  await expect(field(page, "Source")).toHaveCount(0);
  await field(page, "Customer").fill("Maple Tools");
  await field(page, "Customer due date").fill("2027-07-15");
  await field(page, "Reference").fill("SO-309");
  await field(page, "Qty").fill("8");
  await expect(page.locator(".customer-impact")).toContainText("10 → 2");
  await button(page, "Quote lead time").click();
  await expect(page.locator(".quote-summary")).toContainText("8 ready now");
  await expect(page.locator(".quote-summary")).toContainText("Due 2027-07-15");
  expect((await read()).customerOrders).toHaveLength(0);
  await button(page, "Record order").click();
  const owner = page.locator(".customer-entry").filter({ hasText: "SO-309" });
  await expect(owner.locator("summary")).toContainText("Reserved");
  await expect(owner.locator("summary")).toContainText("Due 2027-07-15");
  await field(owner, "Promised date").fill("2027-07-21");
  await button(owner, "Save due date").click();
  await expect(owner.locator("summary")).toContainText("Due 2027-07-21");
  await expect(owner).toContainText("2027-07-15 → 2027-07-21");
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
  await owner.getByRole("tab", { name: "Shipping", exact: true }).click();
  await owner
    .getByRole("combobox", { name: "From location" })
    .selectOption({ label: "B · 3 pcs" });
  await expect(field(owner, "Ship qty")).toHaveValue("3");
  await owner.getByRole("tab", { name: "Order history" }).click();
  await expect(owner.getByRole("tabpanel")).toContainText(
    "2027-07-15 → 2027-07-21",
  );
  await owner.getByRole("tab", { name: "Shipping", exact: true }).click();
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
  await button(page, "New").click();
  await expect(field(page, "Customer")).toBeFocused();
  await button(page, "Cancel").click();
  await tab(page, "Internal").click();
  await expect(tab(page, "Internal")).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/#internal-orders$/);
  await expect(owner).toHaveCount(0);
  await expect(field(page, "Customer")).toHaveCount(0);
  await button(page, "New").click();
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
  await tab(page, "Customer").click();
  await expect(requestRow).toHaveCount(0);
  await field(page, "Search orders").fill("REQ-20");
  await expect(page.locator(".customer-card")).toHaveText(
    "No matching orders.",
  );
  await field(page, "Search orders").fill("maple");
  await owner.locator("summary").click();
  await owner.getByRole("tab", { name: "Shipping", exact: true }).click();
  await button(owner, "Cancel remaining quantity").click();
  await button(owner, "Confirm cancellation").click();
  await button(page, "Complete").click();
  await expect(owner.locator("summary")).toContainText("Cancelled");
  await tab(page, "Internal").click();
  await expect(field(page, "Search orders")).toHaveValue("");
  await expect(requestRow.locator("summary")).toContainText("Partial");
  await requestRow.locator("summary").click();
  await button(requestRow, "Issue stock").click();
  await expect(requestRow).toHaveCount(0);
  await button(page, "Complete").click();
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
  await expect(requestRow.locator("summary")).toContainText("Issued");
  await expect(owner).toHaveCount(0);
  await tab(page, "Customer").click();
  await button(page, "Complete").click();
  await expect(owner.locator("summary")).toContainText("Cancelled");
  await expect(requestRow).toHaveCount(0);
  await fits(page);
});

test("order entry previews the buyer's draft and accounts for existing proposals across both tabs", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, save } = await fixture({ page, request, context, baseURL });
  const team = await (await context.request.get("/api/team")).json();
  const vendor = await context.request.post("/api/team", {
    headers: { origin: baseURL },
    data: {
      action: "add",
      kind: "vendors",
      name: "Valley Metals",
      operationId: crypto.randomUUID(),
      expectedRevision: team.revision,
    },
  });
  expect(vendor.ok(), await vendor.text()).toBeTruthy();
  const { addedId: vendorId } = await vendor.json();
  const buyerId = team.people.find((row) => row.name === "Wes").id;
  const { itemId } = await save({
    action: "saveItem",
    item: {
      sku: "PN-7",
      name: "Retainer",
      unit: "pcs",
      initialQuantity: 10,
      minStock: 4,
      purchaseQty: 5,
      buyerId,
      vendorId,
      unitCents: 125,
    },
  });
  await page.goto(url);
  await button(page, "New").click();
  await field(page, "Customer").fill("Maple Tools");
  await field(page, "Customer due date").fill("2027-07-15");
  await field(page, "Reference").fill("SO-77");
  await field(page, "Qty").fill("5");
  const impact = page.locator(".customer-impact");
  await expect(impact).toContainText("Purchase quantity 5");
  await expect(impact).not.toContainText("A draft PO");
  await field(page, "Qty").fill("6");
  await expect(impact).toContainText(
    "A draft PO for 5 pcs from Valley Metals will go to Wes for review.",
  );
  await button(page, "Record order").click();
  const draft = page.getByRole("link", { name: /Draft for Wes to review/ });
  await expect(draft).toBeVisible();
  const state = await read();
  expect(state.workOrders).toEqual([]);
  expect(state.orders).toHaveLength(1);
  expect(state.orders[0]).toMatchObject({
    status: "draft",
    buyerId,
    vendorId,
    lines: [expect.objectContaining({ stockId: itemId, quantity: 5 })],
  });
  expect(state.items[0]).toMatchObject({
    onHand: 10,
    available: 4,
    projected: 4,
    onOrder: 0,
  });
  await draft.click();
  await expect(page).toHaveURL(/\?order=.*#orders$/);
  await expect(button(page, "Edit draft")).toBeVisible();
  await tab(page, "Internal").click();
  await button(page, "New").click();
  await field(page, "Requested by").fill("Assembly");
  await field(page, "Reference").fill("REQ-12");
  await expect(impact).toContainText("5 pcs in draft POs");
  await expect(impact).not.toContainText("A draft PO");
  await button(page, "Record order").click();
  await expect(page.locator(".customer-entry")).toContainText("REQ-12");
  expect((await read()).orders).toHaveLength(1);
  // Stop new draft generation even if a purchasing rule is already saved.
  const settings = page.locator("#inventory-purchasing");
  await page.goto("/website-settings.html#inventory-purchasing");
  await field(settings, "Show purchasing").uncheck();
  await expect(settings.getByRole("status")).toHaveText("Saved");
  await page.goto(url);
  await button(page, "New").click();
  await field(page, "Customer").fill("Maple Tools");
  await field(page, "Customer due date").fill("2027-07-15");
  await field(page, "Reference").fill("SO-78");
  await field(page, "Qty").fill("5");
  await expect(impact).not.toContainText("PO");
  await button(page, "Record order").click();
  await expect(
    page.locator(".customer-entry").filter({ hasText: "SO-78" }),
  ).toBeVisible();
  expect((await read()).orders).toEqual(state.orders);
});
