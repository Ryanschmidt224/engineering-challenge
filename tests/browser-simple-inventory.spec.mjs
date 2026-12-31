import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const field = (root, name) => root.getByLabel(name, { exact: true });
const settings = "/api/project-engine/settings";
const stock = "/api/inventory";

async function fixture({ request, context, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  async function write(path, value, expectedRevision = null, method = "POST") {
    const result = await context.request.fetch(path, {
      method,
      headers: { origin: baseURL },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...value },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  async function use(features) {
    const current = await read(settings);
    await write(
      settings,
      { value: { ...current, ...features } },
      current.revision,
      "PATCH",
    );
  }
  return {
    read,
    write,
    use,
    save: async (command) =>
      write(stock, command, (await read(stock)).revision),
  };
}

test("Fresh Simple Mode bookmarks skip the full inventory read on every direct route", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  await fixture({ request, context, baseURL });
  const reads = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === stock) reads.push(req.url());
  });
  // Vary the search as well as the hash to force a new document every time.
  for (const tab of [
    "stock",
    "orders",
    "quotes",
    "customer-orders",
    "internal-orders",
    "planning",
    "receiving",
  ]) {
    await page.goto("/inventory.html?bookmark=" + tab + "#" + tab);
    await expect(page.locator("#inventory-hidden")).toBeVisible();
    expect(reads).toEqual([]);
  }
});

test("Simple Mode pauses bookmarked pages, then tracks stock separately from work and purchasing", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, use } = await fixture({ request, context, baseURL });
  let inventoryReads = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === stock) inventoryReads++;
  });
  for (const hash of [
    "stock",
    "manufacturing",
    "orders",
    "quotes",
    "customer-orders",
    "planning",
    "receiving",
  ]) {
    await page.goto("/inventory.html#" + hash);
    await expect(page.locator("#inventory-hidden")).toBeVisible();
    await expect(button(page, "Refresh")).toBeHidden();
  }
  expect(inventoryReads).toBe(0);
  await use({ showInventory: true });
  await page.goto("/inventory.html?stage=stock#stock");
  await button(page, "Add item").click();
  const modal = page.getByRole("dialog");
  await expect(modal).not.toContainText(
    /buyer|purchasing|vendor|reorder|committed/i,
  );
  await field(modal, "Name").fill("Drive plate");
  await field(modal, "Opening quantity").fill("7");
  await button(modal, "Add item").click();
  await expect(
    page.getByRole("heading", { name: "Drive plate" }),
  ).toBeVisible();
  await expect(page.locator("#stock")).not.toContainText(
    /In production|work order|vendor|Committed demand|Preferred vendor|Purchase orders|Projected/i,
  );
  await use({ showInventory: false });
  await page.reload();
  await expect(page.locator("#inventory-hidden")).toBeVisible();
  await use({ showInventory: true });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Drive plate" }),
  ).toBeVisible();
  expect((await read(stock)).items[0].onHand).toBe(7);
  await page.goto("/inventory.html#planning");
  await expect(
    page.getByRole("heading", { name: "Supply planning" }),
  ).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search supply" }),
  ).toBeEditable();
  await expect(page.locator("#stock")).not.toContainText(
    /production|work order|Draft PO/i,
  );
});

async function makePart(write) {
  const projectId = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + projectId;
  const created = await write(base, { name: "Router" });
  const part = await write(
    base + "/items",
    { details: { name: "Wheel", fields: { supply: "made" } } },
    created.revision,
  );
  const { itemId, occurrenceId } = part;
  const { revision } = await write(
    base + "/items/" + itemId + "/manufacturing",
    {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: crypto.randomUUID(),
            title: "Cut plate",
            source: "in-house",
            details: [],
          },
        ],
        rate: null,
        quantity: null,
        builds: [],
      },
    },
    part.revision,
    "PATCH",
  );
  return { projectId, itemId, occurrenceId, revision };
}

test("Solo production keeps setup instructions and manual work available without inventory", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { use, write, save } = await fixture({ request, context, baseURL });
  await use({ showProduction: true });
  const { projectId, itemId, occurrenceId, revision } = await makePart(write);
  await save({
    action: "releaseWorkOrder",
    projectId,
    itemId,
    occurrenceId,
    projectRevision: revision,
    quantity: 2,
  });
  await page.goto("/inventory.html?shop=plan#manufacturing");
  const main = page.getByRole("main");
  await expect(main).toContainText("Cut plate");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Manufacture",
  );
  const tabs = main.getByRole("navigation", { name: "Work Orders" });
  await expect(tabs.locator('[aria-current="page"]')).toHaveText(
    /^◷ In progress/,
  );
  await expect(main).not.toContainText(
    /Assigned to|Department|To make|Traceability|Needs assignment|Bulk Select|inventory/i,
  );
  await main.getByRole("button", { name: "Details for WO-1001" }).click();
  await expect(
    main.getByRole("link", { name: "Open work order" }),
  ).toBeVisible();
  await expect(main).not.toContainText(
    /Ryan|Wyatt|Wes|view inventory|assigned to/i,
  );
  await main.getByRole("link", { name: "Part setup", exact: true }).click();
  await expect(
    page.locator('[data-section="manufacturing"] .mfg-toolbar'),
  ).toBeVisible();
  await expect(main).not.toContainText(
    /Manufacturing owner|Release settings|Bulk Select/,
  );
});

test("Purchasing alone supports an untracked draft while stock-linked orders wait for inventory", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, write, use, save } = await fixture({
    request,
    context,
    baseURL,
  });
  await use({ showPurchasing: true, showInventory: true });
  const team = await write(
    "/api/team",
    { action: "add", kind: "vendors", name: "Metal shop" },
    (await read("/api/team")).revision,
  );
  const item = await save({
    action: "saveItem",
    item: { name: "Brass", unit: "pcs", initialQuantity: 1 },
  });
  const draft = await save({
    action: "saveOrder",
    order: {
      vendorId: team.addedId,
      lines: [{ stockId: item.itemId, quantity: 1, unitCents: 100 }],
    },
  });
  const placed = await save({ action: "place", orderId: draft.orderId });
  await use({ showInventory: false });
  await page.goto("/inventory.html#receiving");
  const main = page.getByRole("main");
  await expect(main).toContainText("Enable Inventory to update this order.");
  await expect(button(main, "Receive items")).toHaveCount(0);
  await main.getByRole("link", { name: placed.orders[0].number }).click();
  await expect(main).toContainText("Enable Inventory to update this order.");
  await expect(button(main, "Cancel order")).toHaveCount(0);
  await button(main, "Back to orders").click();
  await button(page, "New").click();
  const modal = page.getByRole("dialog");
  await expect(modal).not.toContainText(/Buyer|My Work|Inventory item/);
  await field(modal, "Vendor").selectOption(team.addedId);
  await field(modal, "Description").fill("Surface finish");
  await field(modal, "Unit price (USD)").fill("25");
  await button(modal, "Save draft").click();
  await expect(button(main, "Place order")).toBeEnabled();
  await expect(main).not.toContainText(/Buyer|My Work/);
  await use({ showInventory: true });
  await page.goto("/inventory.html?stage=restored#receiving");
  await expect(button(main, "Receive items")).toBeVisible();
  const restored = await read(stock);
  expect(restored.orders).toHaveLength(2);
  expect(restored.items[0].onHand).toBe(1);
});

test("Solo orders reserve stock with automation off and keep replenishment available for manual review", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { use, read, write, save } = await fixture({
    request,
    context,
    baseURL,
  });
  await use({ showInventory: true, showProduction: true });
  const { projectId, itemId } = await makePart(write);
  const { itemId: stockId } = await save({
    action: "saveItem",
    item: {
      name: "Wheel",
      projectId,
      itemId,
      unit: "pcs",
      initialQuantity: 6,
      minStock: 3,
      reorderQty: 4,
    },
  });
  await page.goto("/inventory.html#customer-orders");
  await button(page, "New").click();
  await field(page, "Customer").fill("Metal shop");
  await field(page, "Customer due date").fill("2027-07-15");
  await field(page, "Reference").fill("SO-1");
  await field(page, "Qty").fill("3");
  const impact = page.locator(".customer-impact");
  await expect(impact).toContainText("6 → 3");
  await expect(impact).not.toContainText(
    /owner|release|approval|vendor|batch size/i,
  );
  await button(page, "Record order").click();
  await expect(page.locator(".customer-entry summary")).toContainText(
    "Reserved",
  );
  const orders = await read(stock);
  expect(orders.workOrders).toHaveLength(0);
  expect(orders.items[0]).toMatchObject({ onHand: 6, available: 3 });
  await page.goto("/inventory.html?make=" + stockId + "#manufacturing");
  const shop = page.locator(".shop-page");
  await expect(shop).toContainText("Wheel");
  await expect(shop).not.toContainText(/owner|recheck|bulk select/i);
  await shop.getByRole("link", { name: "Review work order" }).click();
  await expect(field(page, "Order quantity")).toHaveValue("4");
  await button(page, "Release work order").click();
  await expect(page.locator(".wo-dialog-host .mfg-workbook")).toBeVisible();
  const released = await read(stock);
  expect(released.workOrders[0].stockId).toBe(stockId);
  await use({ showInventory: false });
  await page.goto(
    "/inventory.html?job=" + released.workOrders[0].id + "#manufacturing",
  );
  await expect(shop).toContainText(
    "Enable Inventory to continue this stock-linked work order.",
  );
  await expect(shop.getByRole("link", { name: "View task" })).toHaveCount(0);
  await use({ showInventory: true });
  await page.reload();
  await expect(shop.getByRole("link", { name: "View task" })).toBeVisible();
  expect((await read(stock)).workOrders).toEqual(released.workOrders);
});
