import { test, expect } from "@playwright/test";

const inventory = "/api/inventory";
const plan = "/inventory.html#planning";
const button = (area, name) => area.getByRole("button", { name, exact: true });
const item = (page, name) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name }) });
const total = (row, label) => row.locator('td[data-label="' + label + '"]');
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function setup({ context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  async function write(path, expectedRevision, data, method = "POST") {
    const answer = await context.request.fetch(path, {
      method,
      headers: { origin: baseURL },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  }
  const save = async (data) =>
    write(inventory, (await read(inventory)).revision, data);
  async function project(name) {
    const id = crypto.randomUUID();
    const path = "/api/project-engine/projects/" + id;
    let { revision } = await write(path, null, { name });
    return {
      id,
      async add(target, data, method) {
        const result = await write(path + target, revision, data, method);
        revision = result.revision;
        return result;
      },
    };
  }
  return { read, write, save, project };
}

test("supply planning combines project pins and keeps partial drafts out of incoming stock", async ({
  context,
  request,
  baseURL,
  page,
}, info) => {
  const f = await setup({ context, request, baseURL });
  const first = await f.project("Index table");
  const part = await first.add("/items", {
    details: { name: "Angular bearing", fields: { supply: "purchased" } },
    build: { quantity: 4 },
  });
  const second = await f.project("Robot arm");
  await second.add("/library-items", {
    sourceProjectId: first.id,
    sourceItemId: part.itemId,
    sourceOccurrenceId: part.occurrenceId,
    build: { quantity: 6 },
  });
  const spacer = await second.add("/items", {
    details: { name: "Spacer" },
    build: { quantity: 2 },
  });
  const team = await f.write(
    "/api/team",
    (await f.read("/api/team")).revision,
    { action: "add", kind: "vendors", name: "Precision Supply" },
  );
  const saved = await f.save({
    action: "saveItem",
    item: {
      name: "Angular bearing",
      sku: "BR-25",
      unit: "pcs",
      projectId: first.id,
      itemId: part.itemId,
      initialQuantity: 1,
      unitCents: 500,
      vendorId: team.addedId,
    },
  });
  const makeOrder = (quantity) =>
    f.save({
      action: "saveOrder",
      order: {
        vendorId: team.addedId,
        buyerId: team.ownerPersonId,
        lines: [{ stockId: saved.itemId, quantity, unitCents: 500 }],
      },
    });
  const placed = await makeOrder(2);
  await f.save({ action: "place", orderId: placed.orderId });
  const draft = await makeOrder(3);
  await page.goto("/inventory.html");
  await page.getByRole("link", { name: "Plan supply" }).click();
  await expect(
    page.getByRole("heading", { name: "Supply planning" }),
  ).toBeVisible();
  const bearing = item(page, /BR-25/);
  await expect(total(bearing, "Demand")).toHaveText("10 pcs");
  await expect(total(bearing, "On order")).toHaveText("2");
  await expect(total(bearing, "Shortage")).toHaveText("7 pcs");
  await expect(bearing).toContainText("3 pcs in drafts");
  await expect(
    item(page, /Spacer/).getByRole("link", { name: "Add stock item" }),
  ).toHaveAttribute(
    "href",
    "/inventory.html?project=" +
      second.id +
      "&item=" +
      spacer.itemId +
      "&unit=pcs",
  );
  await page
    .getByRole("combobox", { name: "Project", exact: true })
    .selectOption(first.id);
  await expect(item(page, /Spacer/)).toHaveCount(0);
  await expect(total(bearing, "Shortage")).toHaveText("7 pcs");
  await bearing.getByRole("button", { name: /BR-25/ }).click();
  const detail = page.locator(".planning-detail");
  await expect(detail).toContainText("Index table");
  await expect(detail).toContainText("Robot arm");
  await expect(detail.getByRole("link", { name: /PO-/ })).toHaveAttribute(
    "href",
    "/inventory.html?order=" + draft.orderId + "#orders",
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 860 });
    await fits(page);
    await page.screenshot({
      path: info.outputPath("plan-" + width + ".png"),
      fullPage: true,
    });
  }
  await button(bearing, "Draft PO · 4 pcs").click();
  const dialog = page.getByRole("dialog", { name: "New purchase order" });
  await expect(dialog.getByLabel("Quantity")).toHaveValue("4");
  await expect(dialog.getByLabel("Inventory item")).toHaveValue(
    "BR-25 - Angular bearing",
  );
  await button(dialog, "Save draft").click();
  await expect(dialog).toBeHidden();
  await page.goto(plan);
  await expect(bearing).toContainText("7 pcs in drafts");
  await expect(total(bearing, "Shortage")).toHaveText("7 pcs");
  await expect(bearing.getByRole("button", { name: /Draft PO/ })).toHaveCount(
    0,
  );
  await page.goto("/website-settings.html#inventory-purchasing");
  const panel = page.locator("#inventory-purchasing");
  await panel.getByLabel("Show purchasing", { exact: true }).uncheck();
  await expect(panel.getByRole("status")).toHaveText("Saved");
  await page.goto(plan);
  await expect(total(bearing, "Shortage")).toHaveText("9 pcs");
  await expect(page.getByRole("main")).not.toContainText(
    /On order|Draft PO|in drafts/,
  );
});

test("an order-only requirement is searchable by job and project without subtracting reserved pieces twice", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL });
  const project = await f.project("Guide fixture");
  const { itemId, occurrenceId } = await project.add("/items", {
    details: { name: "Locating block", fields: { supply: "made" } },
    build: { quantity: 2 },
  });
  const { revision } = await project.add(
    "/items/" + itemId + "/manufacturing",
    {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: crypto.randomUUID(),
            title: "Mill",
            source: "in-house",
            assignee: "Ryan",
            details: [],
          },
        ],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    "PATCH",
  );
  const { workOrderId } = await f.save({
    action: "releaseWorkOrder",
    projectId: project.id,
    itemId,
    occurrenceId,
    quantity: 2,
    projectRevision: revision,
  });
  const { itemId: stockId } = await f.save({
    action: "saveItem",
    item: { name: "Blank stock", unit: "pcs", initialQuantity: 5 },
  });
  for (const [kind, quantity] of [
    ["require", 8],
    ["reserve", 3],
  ])
    await f.save({
      action: "workMaterial",
      workOrderId,
      stockId,
      kind,
      quantity,
    });
  await page.goto(plan);
  const stock = item(page, /Blank stock/);
  await page
    .getByRole("combobox", { name: "Project", exact: true })
    .selectOption(project.id);
  await expect(total(stock, "Demand")).toHaveText("8 pcs");
  await expect(total(stock, "Reserved")).toHaveText("3");
  await expect(total(stock, "Shortage")).toHaveText("3 pcs");
  await button(page, "All demand").click();
  await expect(item(page, /Locating block/)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search supply" }).fill("WO-1001");
  await expect(item(page, /Locating block/)).toHaveCount(0);
  await stock.getByRole("button", { name: /Blank stock/ }).click();
  await expect(page.getByRole("link", { name: "WO-1001" })).toHaveAttribute(
    "href",
    "/inventory.html?job=" + workOrderId + "&run=1#manufacturing",
  );
  await expect(page.locator(".planning-detail")).toContainText("Guide fixture");
  await button(page, "Back to stock").click();
  await expect(button(page, "Add item")).toBeVisible();
});
