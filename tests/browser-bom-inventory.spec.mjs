import { test, expect } from "@playwright/test";

const origin = "http://127.0.0.1:4173";
const headers = { origin };
const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
const stockColumns = ["On hand", "On order", "Shortage"];

async function post(api, path, data) {
  const result = await api.post(path, { headers, data });
  expect(result.ok(), await result.text()).toBe(true);
  return result.json();
}
async function projectFixture(api, confirmDuplicateName = false) {
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  let revision = null;
  const write = async (path, data) => {
    const result = await post(api, base + path, {
      ...data,
      ...(path === "/items" ? { confirmDuplicateName } : {}),
      expectedRevision: revision,
      operationId: crypto.randomUUID(),
    });
    revision = result.revision;
    return result;
  };
  await write("", { name: "Assembly stock" });
  const assembly = await write("/items", {
    details: { name: "Drive", is_assembly: true },
    build: { quantity: 2 },
  });
  const plate = await write("/items", {
    details: { name: "Plate" },
    parentId: assembly.occurrenceId,
    build: { quantity: 4 },
  });
  await write("/items", { details: { name: "Caliper", is_tool: true } });
  return {
    project,
    base,
    assembly,
    plate,
    write,
    url: "/project.html?project=" + project + "&view=bom",
  };
}
async function workshopPart(api, write) {
  const familyId = crypto.randomUUID(),
    productId = crypto.randomUUID();
  await post(api, "/api/workshop", {
    entity: "family",
    expectedRevision: null,
    record: { id: familyId, name: "Bearings", kind: "part", fields: [] },
  });
  await post(api, "/api/workshop", {
    entity: "product",
    expectedRevision: null,
    expectedFamilyRevision: 1,
    record: {
      id: productId,
      family_id: familyId,
      name: "Axial bearing",
      mpn: "AB-23",
      supplier_links: [],
      field_values: {},
    },
  });
  const part = await write("/workshop-items", {
    selection: {
      familyId,
      productId,
      expectedFamilyRevision: 1,
      expectedProductRevision: 1,
    },
    build: { quantity: 5 },
  });
  return { part, productId, familyId };
}
test.beforeEach(async ({ request, context }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const index = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, index),
      value: cookie.slice(index + 1),
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
});
async function selectStock(page) {
  await button(page, "Columns").click();
  for (const name of stockColumns)
    await page.getByRole("checkbox", { name, exact: true }).check();
  await button(page, "Done").click();
}
function stockCells(row) {
  return row.locator(
    'td[data-column="On hand"],td[data-column="On order"],td[data-column="Shortage"]',
  );
}

test("BOM inventory is opt-in, retries errors and preserves row expansion and column preferences", async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await projectFixture(context.request);
  let reads = 0;
  await page.route("**/api/inventory*", async (route) => {
    reads++;
    if (reads === 1)
      return route.fulfill({
        status: 503,
        json: { error: "Temporarily unavailable" },
      });
    const item = {
      projectId: f.project,
      itemId: f.plate.itemId,
      unit: "pcs",
      onHand: 2,
      onOrder: 3,
    };
    return route.fulfill({
      json: {
        revision: "one",
        orders: [],
        items: [
          { ...item, archived: true, onHand: 99 },
          { ...item, unit: "box", onHand: 99 },
          { ...item, projectId: "other", onHand: 99 },
          item,
        ],
      },
    });
  });
  await page.goto(f.url);
  const table = page.getByRole("table", { name: "Bill of materials" });
  await expect(table.locator("thead th")).toHaveText([
    "Part number",
    "Name",
    "Total quantity",
    "Unit",
  ]);
  const plate = table.getByRole("row").filter({ hasText: "Plate" });
  await plate.locator(".project-bom-number").click();
  const link = table
    .locator(".project-bom-usages")
    .getByRole("link", { name: "Inventory", exact: true });
  await expect(link).toHaveAttribute(
    "href",
    "/inventory.html?project=" +
      f.project +
      "&item=" +
      f.plate.itemId +
      "&unit=pcs",
  );
  expect(reads).toBe(0);
  await selectStock(page);
  await expect(stockCells(plate)).toHaveText(["—", "—", "—"]);
  await expect(
    page.getByRole("status").filter({ hasText: "Inventory unavailable" }),
  ).toBeVisible();
  expect(reads).toBe(1);
  await button(page, "Retry inventory").click();
  await expect(stockCells(plate)).toHaveText(["2", "3", "3"]);
  await expect(
    stockCells(
      table
        .getByRole("row")
        .filter({ hasText: "Drive" })
        .filter({ has: page.locator(".project-bom-name") }),
    ),
  ).toHaveText(["0", "0", "2"]);
  await expect(link).toBeVisible();
  await expect(
    page.getByText(/Viewing this BOM does not reserve stock/),
  ).toBeVisible();
  await page.getByLabel("Items to show").selectOption("all");
  await expect(
    stockCells(table.getByRole("row").filter({ hasText: "Caliper" })),
  ).toHaveText(["—", "—", "—"]);
  await button(page, "Resize Shortage column").press("ArrowRight");
  await expect(stockCells(plate)).toHaveText(["2", "3", "3"]);
  expect(reads).toBe(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await button(page, "Resize Shortage column").blur();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath("bom-stock-phone.png") });
  await page.reload();
  await expect(stockCells(plate)).toHaveText(["2", "3", "3"]);
  expect(reads).toBe(3);
  await button(page, "Columns").click();
  await button(page, "Restore defaults").click();
  await expect(table.locator("thead th")).toHaveCount(4);
  await expect(button(page, "Refresh inventory")).toBeHidden();
  await page.reload();
  await expect(table.locator("thead th")).toHaveCount(4);
  expect(reads).toBe(3);
});

test("Workshop and BOM links identify the same product without fetching stock for the default view", async ({
  page,
  context,
}, info) => {
  const f = await projectFixture(context.request),
    { part, productId } = await workshopPart(context.request, f.write);
  let reads = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/inventory")) reads++;
  });
  await page.goto(f.url);
  await button(page, "Columns").click();
  await page.getByRole("checkbox", { name: "Actions", exact: true }).check();
  await button(page, "Done").click();
  const bearing = page.getByRole("row").filter({ hasText: "Axial bearing" });
  const target =
    "/inventory.html?project=" +
    f.project +
    "&item=" +
    part.itemId +
    "&unit=pcs&product=" +
    productId;
  await expect(
    bearing.getByRole("link", { name: "Inventory", exact: true }),
  ).toHaveAttribute("href", target);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/workshop.html?product=" + productId);
    const detail = page.locator("#workshop-detail");
    await expect(
      detail.getByRole("heading", { name: "Axial bearing", exact: true }),
    ).toBeInViewport();
    const link = detail.getByRole("link", { name: "Inventory", exact: true });
    await expect(link).toHaveAttribute(
      "href",
      "/inventory.html?product=" + productId,
    );
    await expect(link).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);
    if (width === 390)
      await page.screenshot({
        path: info.outputPath("workshop-inventory-phone.png"),
      });
  }
  expect(reads).toBe(0);
});

test("BOM uses product stock across projects and counts only outstanding order quantities", async ({
  page,
  context,
}, info) => {
  const api = context.request;
  const f = await projectFixture(api);
  const { productId, familyId, part } = await workshopPart(api, f.write);
  // These are deliberately different parts with the same names.
  const second = await projectFixture(api, true);
  await second.write("/workshop-items", {
    selection: {
      familyId,
      productId,
      expectedFamilyRevision: 1,
      expectedProductRevision: 1,
    },
    build: { quantity: 1 },
  });
  const write = async (command, path = "/api/inventory") =>
    post(api, path, {
      expectedRevision: (await (await api.get(path)).json()).revision,
      operationId: crypto.randomUUID(),
      ...command,
    });
  const { addedId: vendorId, ownerPersonId: buyerId } = await write(
    { action: "add", kind: "vendors", name: "North bearings" },
    "/api/team",
  );
  await write({
    action: "saveItem",
    item: {
      name: "Plate",
      unit: "pcs",
      initialQuantity: 6,
      projectId: f.project,
      itemId: f.plate.itemId,
    },
  });
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      name: "Axial bearing",
      unit: "pcs",
      initialQuantity: 2,
      projectId: f.project,
      itemId: part.itemId,
      productId,
    },
  });
  const { orderId, orders } = await write({
    action: "saveOrder",
    order: {
      vendorId,
      buyerId,
      lines: [{ stockId, quantity: 2, unitCents: 425 }],
    },
  });
  const lineId = orders.find((order) => order.id === orderId).lines[0].id;
  await page.goto(f.url);
  await selectStock(page);
  const plate = stockCells(page.getByRole("row").filter({ hasText: "Plate" }));
  const bearing = stockCells(
    page.getByRole("row").filter({ hasText: "Axial bearing" }),
  );
  await expect(plate).toHaveText(["6", "0", "2"]);
  await expect(bearing).toHaveText(["2", "0", "3"]);
  await write({ action: "place", orderId });
  await button(page, "Refresh inventory").click();
  await expect(bearing).toHaveText(["2", "2", "1"]);
  await write({ action: "receive", orderId, lines: [{ lineId, quantity: 1 }] });
  await button(page, "Refresh inventory").click();
  await expect(bearing).toHaveText(["3", "1", "1"]);
  await page.screenshot({ path: info.outputPath("bom-stock-desktop.png") });
  await page.goto(second.url);
  await expect(plate).toHaveText(["0", "0", "8"]);
  await expect(bearing).toHaveText(["3", "1", "0"]);
  const stockURL = "/inventory.html?stock=" + stockId + "#stock";
  await bearing.getByRole("link").click();
  await expect(page).toHaveURL(stockURL);
  await expect(
    page.getByRole("heading", { name: "Axial bearing", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Open Workshop product", exact: true })
    .click();
  await page
    .locator("#workshop-detail")
    .getByRole("link", { name: "Inventory", exact: true })
    .click();
  await expect(page).toHaveURL(stockURL);
});

test("a BOM part adds stock in its own unit without copying demand into the opening balance", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await projectFixture(context.request);
  await f.write("/items/" + f.plate.itemId + "/placements", {
    build: { quantity: 1.3, unit: "m" },
  });
  await page.goto(f.url);
  const plate = page.getByRole("row").filter({ hasText: "Plate" });
  const metre = plate.filter({
    has: page.getByRole("cell", { name: "m", exact: true }),
  });
  await metre.locator(".project-bom-number").click();
  await page
    .locator(".project-bom-usages")
    .getByRole("link", { name: "Inventory", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Add item" });
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Plate");
  await expect(editor.getByLabel("Unit", { exact: true })).toHaveValue("m");
  const opening = editor.getByLabel("Opening quantity", { exact: true });
  await expect(opening).toHaveValue("0");
  await opening.fill("0.2");
  await button(editor, "Add item").click();
  await expect(
    page.getByRole("heading", { name: "Stock history", exact: true }),
  ).toBeVisible();
  await page.goto(f.url);
  await selectStock(page);
  await expect(stockCells(metre)).toHaveText(["0.2", "0", "1.1"]);
  await expect(
    stockCells(
      plate.filter({
        has: page.getByRole("cell", { name: "pcs", exact: true }),
      }),
    ),
  ).toHaveText(["0", "0", "8"]);
});

test("Workshop, project BOMs and the inventory detail share native and pinned stock after membership changes", async ({
  page,
  context,
}) => {
  const api = context.request;
  const f = await projectFixture(api);
  const native = { projectId: f.project, itemId: f.plate.itemId };
  const target = await projectFixture(api, true);
  const pin = await target.write("/library-items", {
    sourceProjectId: f.project,
    sourceItemId: f.plate.itemId,
    sourceOccurrenceId: f.plate.occurrenceId,
    build: { quantity: 7 },
  });
  const stock = async (ref, name, initialQuantity) =>
    post(api, "/api/inventory", {
      action: "saveItem",
      operationId: crypto.randomUUID(),
      expectedRevision: (await (await api.get("/api/inventory")).json())
        .revision,
      item: { ...ref, unit: "pcs", name, initialQuantity },
    });
  const original = await stock(native, "Source plate", 5);
  const partId = original.items[0].partId;
  expect(partId).toMatch(/^[a-f0-9]{32}$/);
  const pinned = { projectId: target.project, itemId: pin.itemId };
  const duplicate = await api.post("/api/inventory", {
    headers,
    data: {
      action: "saveItem",
      operationId: crypto.randomUUID(),
      expectedRevision: original.revision,
      item: {
        ...pinned,
        unit: "pcs",
        name: "Pinned plate",
        initialQuantity: 3,
      },
    },
  });
  expect(duplicate.status()).toBe(409);
  const stockURL = "/inventory.html?stock=" + original.itemId + "#stock";
  for (const query of [
    { partId },
    { project: pinned.projectId, item: pinned.itemId },
  ]) {
    await page.goto("/inventory.html?" + new URLSearchParams(query));
    await expect(page).toHaveURL(stockURL);
  }
  const familyId = crypto.randomUUID();
  await post(api, "/api/workshop", {
    entity: "family",
    expectedRevision: null,
    record: { id: familyId, name: "Stock plate", kind: "part", fields: [] },
  });
  const set = async (workshop) => {
    const path = "/api/project-engine/library";
    const { items } = await (await api.get(path)).json();
    const item = items.find(
      (i) => i.projectId === native.projectId && i.itemId === native.itemId,
    );
    expect(item.stock).toEqual([{ unit: "pcs", quantity: 5 }]);
    const response = await api.patch(path, {
      headers,
      data: {
        ...native,
        workshop,
        expectedRevision: item.membershipRevision,
        operationId: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { productId } = await set({ familyId, expectedFamilyRevision: 1 });
  await page.goto("/workshop.html?product=" + productId);
  await page
    .locator("#workshop-detail")
    .getByRole("link", { name: "Inventory", exact: true })
    .click();
  await expect(page).toHaveURL(stockURL);
  await expect(
    page.getByRole("link", { name: "Open Workshop product" }),
  ).toHaveAttribute("href", "/workshop.html?product=" + productId);
  await page.getByRole("link", { name: "Open part", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("from") === "parts" &&
      url.searchParams.get("partId") === partId &&
      !url.searchParams.has("project"),
  );
  await expect(page.locator(".project-part-overview")).toBeVisible();
  await expect(
    page.locator(".project-tree, .project-build-controls"),
  ).toHaveCount(0);
  await set(false);
  await page.goto(f.url);
  await selectStock(page);
  const plate = stockCells(page.getByRole("row").filter({ hasText: "Plate" }));
  await expect(plate).toHaveText(["5", "0", "3"]);
  await plate.getByRole("link").click();
  await expect(page).toHaveURL(stockURL);
  await set(true);
  const state = await (await api.get("/api/inventory")).json();
  expect(state.revision).toEqual(original.revision);
  expect(state.items).toHaveLength(1);
});
