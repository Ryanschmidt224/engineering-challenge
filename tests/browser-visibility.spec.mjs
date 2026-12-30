import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const settings = "/website-settings.html#inventory-purchasing";

async function fixture({ page, context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  async function read(path) {
    const response = await api.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  async function write(path, expectedRevision, data, method = "POST") {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const team = await write("/api/team", (await read("/api/team")).revision, {
    action: "add",
    kind: "vendors",
    name: "Foothill Metals",
  });
  const panel = page.locator("#inventory-purchasing");
  const inventory = panel.getByLabel("Show inventory", { exact: true });
  const purchasing = panel.getByLabel("Show purchasing", { exact: true });
  async function show(showInventory, showPurchasing) {
    await page.goto(settings);
    for (const [control, checked] of [
      [inventory, showInventory],
      [purchasing, showPurchasing],
    ]) {
      await expect(control).toBeEnabled();
      if ((await control.isChecked()) === checked) continue;
      await control.setChecked(checked);
      await expect(panel.getByRole("status")).toHaveText("Saved");
      await expect(control).toBeEnabled();
    }
    expect(await read("/api/project-engine/settings")).toMatchObject({
      showInventory,
      showPurchasing,
    });
  }
  return {
    team,
    read,
    write,
    inventory,
    purchasing,
    show,
    stock: () => read("/api/inventory"),
  };
}

test("Inventory and purchasing are independently optional and preserve an open order and existing stock", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  const path = "/api/inventory";
  const item = await f.write(path, (await f.stock()).revision, {
    action: "saveItem",
    item: { name: "Bearing holder", unit: "pcs", initialQuantity: 2 },
  });
  const draft = await f.write(path, item.revision, {
    action: "saveOrder",
    order: {
      vendorId: f.team.addedId,
      buyerId: f.team.ownerPersonId,
      lines: [{ stockId: item.itemId, quantity: 6, unitCents: 1520 }],
    },
  });
  const placed = await f.write(path, draft.revision, {
    action: "place",
    orderId: draft.orderId,
  });
  const [order] = placed.orders;
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const orders = page.getByRole("navigation", { name: "Orders", exact: true });
  const link = (name) => nav.getByRole("link", { name, exact: true });
  const inventoryLink = page
    .getByRole("navigation", { name: "Manufacture / Assemble", exact: true })
    .getByRole("link", { name: "Inventory", exact: true });
  const po = orders.getByRole("link", { name: "Purchase orders", exact: true });
  const main = page.getByRole("main");
  const stockURL = "/inventory.html?stock=" + item.itemId + "#stock";
  const orderURL = "/inventory.html?order=" + order.id + "#orders";
  await page.goto(settings);
  await expect(f.inventory).toBeChecked();
  await expect(f.purchasing).toBeChecked();
  await page.goto("/inventory.html#stock");
  await expect(link("Manufacture / Assemble")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(link("Quotes & Orders")).toBeVisible();
  await expect(orders).toBeHidden();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Inventory");
  await expect(page).toHaveTitle(/Inventory — Building Schmidt/);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(button(main, "Reorder")).toBeVisible();

  await page.goto("/tasks.html");
  await expect(main).toContainText(order.number);
  await f.show(true, false);
  await page.goto("/tasks.html?project=purchasing&item=" + order.id);
  await expect(main).toContainText("No ready tasks");
  await expect(main).not.toContainText(order.number);
  await expect(button(main, "Ready")).toHaveAttribute(
    "aria-description",
    "0 tasks",
  );
  await page.goto(orderURL);
  await expect(button(main, "Adjust stock")).toBeVisible();
  await expect(link("Manufacture / Assemble")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(po).toBeHidden();
  await expect(button(main, "Reorder")).toBeHidden();
  await expect(main).not.toContainText("On order");
  await link("Quotes & Orders").click();
  await expect(orders.getByRole("link")).toHaveText([
    "Quotes",
    "Customer orders",
    "Internal orders",
  ]);
  await expect(po).toBeHidden();
  await expect(
    main.getByRole("searchbox", { name: "Search quotes" }),
  ).toBeEditable();
  await expect(
    main.getByRole("tab", { name: "Quote requests to vendors" }),
  ).toHaveCount(0);
  await expect(
    main.getByRole("searchbox", { name: "Search RFQs" }),
  ).toHaveCount(0);
  await orders
    .getByRole("link", { name: "Customer orders", exact: true })
    .click();
  await expect(
    main.getByRole("searchbox", { name: "Search orders" }),
  ).toBeEditable();
  await expect(
    main.getByRole("tab", { name: "Vendor purchase orders" }),
  ).toHaveCount(0);
  await expect(main.getByRole("searchbox", { name: "Search POs" })).toHaveCount(
    0,
  );
  await page.goto(stockURL);
  await expect(button(main, "Edit item")).toBeVisible();
  await expect(main).not.toContainText(order.number);

  await f.show(false, false);
  await page.reload();
  await expect(f.inventory).not.toBeChecked();
  await expect(f.purchasing).not.toBeChecked();
  await page.goto(orderURL);
  await expect(
    main.getByRole("link", { name: /website settings/i }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Pinned pages" })
      .getByRole("link", { name: "Parts" }),
  ).toBeVisible();
  await expect(link("Quotes & Orders")).toBeHidden();
  await expect(inventoryLink).toBeHidden();
  await expect(po).toBeHidden();
  await expect(main).not.toContainText(order.number);
  await expect(main).not.toContainText("Bearing holder");

  await f.show(false, true);
  await link("Quotes & Orders").click();
  await expect(orders.getByRole("link")).toHaveText([
    "Purchase orders",
    "Receiving",
  ]);
  await expect(button(main, "New purchase order")).toBeVisible();
  await expect(inventoryLink).toBeHidden();
  await expect(po).toHaveAttribute("aria-current", "page");
  await page.goto(stockURL);
  await expect(main.getByRole("link", { name: order.number })).toBeVisible();
  await expect(button(main, "Adjust stock")).toBeHidden();
  await button(main, "New purchase order").click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByLabel("Description", { exact: true })).toBeVisible();
  await expect(editor.getByLabel("Inventory item")).toBeHidden();
  await button(editor, "Cancel").click();

  await f.show(true, true);
  await page.goto(orderURL);
  const detail = main.getByRole("heading", { name: order.number, exact: true });
  await expect(detail).toBeVisible();
  await expect(page).toHaveTitle(/Purchase orders · Orders/);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Purchase orders",
  );
  await expect(po).toHaveAttribute("aria-current", "page");
  await page.goto("/inventory.html#stock");
  await expect(page).toHaveURL(/inventory\.html#stock$/);
  await expect(link("Manufacture / Assemble")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(button(main, "Adjust stock")).toBeVisible();
  await page.goBack();
  await expect(detail).toBeVisible();
  await expect(po).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(link("Manufacture / Assemble")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto(stockURL);
  await expect(button(main, "Edit item")).toBeVisible();
  await expect(link("Quotes & Orders")).toHaveAttribute(
    "href",
    "/inventory.html#orders",
  );
  await link("Quotes & Orders").click();
  await expect(page).toHaveURL(/inventory\.html#orders$/);
  await expect(main.getByRole("link", { name: order.number })).toBeVisible();
  await orders.getByRole("link", { name: "Receiving", exact: true }).click();
  await expect(page).toHaveURL(/inventory\.html#receiving$/);
  await page.goBack();
  await expect(page).toHaveURL(/inventory\.html#orders$/);
  await page.goBack();
  await expect(button(main, "Edit item")).toBeVisible();
  const restored = await f.stock();
  expect(restored.items).toEqual(placed.items);
  expect(restored.orders).toEqual(placed.orders);
  expect(restored.movements).toEqual(placed.movements);
});

test("Hidden features leave manual production usable and protect work awaiting a purchase receipt", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  const created = await f.write(base, null, { name: "Optional features" });
  const part = await f.write(base + "/items", created.revision, {
    details: { name: "Clamp", fields: { supply: "made" } },
  });
  const operation = {
    id: crypto.randomUUID(),
    title: "Order material",
    source: "outside",
    details: [],
    assignee: "Ryan",
    assigneeId: f.team.ownerPersonId,
    vendor: "Foothill Metals",
    vendorId: f.team.addedId,
    partCost: 12,
  };
  await f.write(
    base + "/items/" + part.itemId + "/manufacturing",
    part.revision,
    {
      occurrenceId: part.occurrenceId,
      plan: {
        workOrders: true,
        operations: [operation],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    "PATCH",
  );
  const view = page.locator('[data-section="manufacturing"]');
  const dialog = view.locator(".wo-dialog-host .mfg-workbook");
  const finish = dialog.locator(
    ".mfg-chain-row .mfg-state input[type=checkbox]",
  );
  const purchase = button(dialog, "Purchase order");
  async function openPart() {
    await page.goto(
      "/project.html?" +
        new URLSearchParams({
          project,
          item: part.itemId,
          occurrence: part.occurrenceId,
        }),
    );
    await expect(view).toBeAttached();
    if ((await view.getAttribute("open")) === null)
      await view.locator(":scope > summary").click();
    await expect(button(view, "Create work order from part")).toBeVisible();
  }
  async function release(track) {
    await button(view, "Create work order from part").click();
    await view.getByLabel("Order quantity", { exact: true }).fill("4");
    const checkbox = view.getByLabel("Track finished parts in inventory");
    if (track) await expect(checkbox).toBeChecked();
    else await expect(checkbox).toBeHidden();
    await button(view, "Release work order").click();
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/inventory\.html\?job=.*#manufacturing$/);
  }
  await f.show(false, false);
  await openPart();
  await release(false);
  await expect(purchase).toBeHidden();
  await button(dialog, "Mark ordered").click();
  await button(dialog, "Mark received").click();
  await finish.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/project\.html\?.*show=manufacturing$/);
  const manual = await f.stock();
  expect(manual.workOrders[0].completedAt).toBeTruthy();
  expect(manual.items).toHaveLength(0);
  expect(manual.orders).toHaveLength(0);

  await f.show(true, true);
  await openPart();
  await release(true);
  const drafted = await f.stock();
  expect(drafted.orders).toHaveLength(1);
  expect(drafted.orders[0]).toMatchObject({
    buyerId: f.team.ownerPersonId,
    vendorId: f.team.addedId,
    status: "draft",
    lines: [
      { workOrderId: drafted.workOrders.find((row) => !row.completedAt).id },
    ],
  });
  await purchase.click();
  const po = dialog.locator(".route-po");
  await expect(po).toContainText(drafted.orders[0].number);
  await expect(button(po, "Create PO")).toHaveCount(0);
  await button(po, "Review PO").click();
  await button(po, "Place order").click();
  await expect(button(po, "Receive items")).toBeVisible();
  const before = await f.stock();
  const pending = before.workOrders.find((row) => !row.completedAt);
  await page.goto("/inventory.html?order=" + before.orders[0].id + "#orders");
  const source = page.locator(".purchase-source a");
  await expect(source).toHaveAttribute(
    "href",
    "/inventory.html?job=" +
      pending.id +
      "&run=1&operation=" +
      pending.operations[0].id +
      "#manufacturing",
  );
  await source.click();
  await expect(dialog).toContainText(pending.number);
  await expect(finish).toBeDisabled();
  await f.show(true, false);
  await openPart();
  await button(view, "Open " + pending.number).click();
  await expect(finish).toBeDisabled();
  await expect(purchase).toBeHidden();
  await expect(dialog).not.toContainText(before.orders[0].number);
  await expect(dialog).toContainText(/show purchasing/i);
  await expect(button(dialog, "Mark received")).toBeHidden();
  await page.goto("/tasks.html");
  const tasks = page.getByRole("main");
  await expect(
    tasks.getByRole("link", { name: "Show purchasing in Website Settings" }),
  ).toHaveAttribute("href", settings);
  await expect(tasks).not.toContainText(before.orders[0].number);
  const after = await f.stock();
  expect(after.orders).toEqual(before.orders);
  expect(after.workOrders).toEqual(before.workOrders);
});
