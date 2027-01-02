import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const uid = () => crypto.randomUUID();

async function setup({ page, context, request, baseURL }) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path) => (await api.get(path)).json();
  async function write(path, expectedRevision, data, method = "POST") {
    const res = await api.fetch(path, {
      method,
      headers: { origin },
      data: { ...data, operationId: uid(), expectedRevision },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  }
  const inventory = () => read("/api/inventory");
  const post = async (data) =>
    write("/api/inventory", (await inventory()).revision, data);
  const project = uid();
  const route = "/api/project-engine/projects/" + project;
  const created = await write(route, null, { name: "Stock planning" });
  const part = await write(route + "/items", created.revision, {
    details: { name: "End plate", fields: { supply: "made" } },
  });
  const { itemId, occurrenceId } = part;
  const opId = uid();
  const { revision } = await write(
    route + "/items/" + itemId + "/manufacturing",
    part.revision,
    {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: opId,
            title: "Mill",
            department: "Mill",
            source: "in-house",
            assignee: "Ryan",
            details: [],
          },
        ],
        rate: null,
        quantity: null,
        builds: [],
      },
    },
    "PATCH",
  );
  const { itemId: stockId } = await post({
    action: "saveItem",
    item: {
      sku: "AL-02",
      name: "Aluminum bar",
      unit: "ft",
      location: "A1",
      initialQuantity: 8,
    },
  });
  const release = async (quantity) => {
    const result = await post({
      action: "releaseWorkOrder",
      projectId: project,
      itemId,
      occurrenceId,
      projectRevision: revision,
      quantity,
    });
    return result.workOrders.find((job) => job.id === result.workOrderId);
  };
  return {
    release,
    stockId,
    errors,
    inventory,
    post,
    project,
    itemId,
    occurrenceId,
    read,
    write,
    route,
    opId,
  };
}

test("Work Orders defaults to Open and keeps bookmarked views and traceability available", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  await setup({ page, context, request, baseURL });
  await page.goto("/inventory.html#manufacturing");
  await expect(page).toHaveTitle("Work Orders — Building Schmidt");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("To Make");
  const shop = page.locator(".shop-page");
  const tabs = shop.getByRole("navigation", { name: "Work Orders" });
  await expect(tabs.getByRole("link")).toHaveText([
    /^Coming soon\s*\d+$/,
    /^◷ In progress\s*\d+$/,
    /^✓ Completed\s*\d+$/,
  ]);
  await expect(shop.getByRole("link", { name: "+ Create New" })).toBeVisible();
  const current = tabs.locator('[aria-current="page"]');
  await expect(current).toHaveText(/^◷ In progress/);
  await expect(shop.getByRole("link", { name: "Traceability" })).toHaveCount(0);
  await tabs.getByRole("link", { name: /^✓ Completed/ }).click();
  await expect(page).toHaveURL("/inventory.html?shop=done#manufacturing");
  await page.reload();
  await expect(current).toHaveText(/^✓ Completed/);
});

test("Work Orders shows live ready and waiting operations and opens each job’s setup and inline work order", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { release, stockId, post, errors } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  const ready = await release(4);
  const waiting = await release(6);
  await post({
    action: "workMaterial",
    workOrderId: waiting.id,
    stockId,
    kind: "require",
    quantity: 3,
  });
  const closed = await release(2);
  await post({
    action: "advanceWorkOrder",
    workOrderId: closed.id,
    opId: closed.operations[0].id,
    transition: "complete",
    good: 1,
  });
  await page.goto("/inventory.html?job=" + ready.id + "#manufacturing");
  const shop = page.locator(".shop-page");
  await expect(shop).toBeVisible();
  await expect(
    shop.getByRole("link", { name: "View Ryan’s task" }),
  ).toHaveAttribute(
    "href",
    new RegExp(
      "person=" + ready.operations[0].assigneeId + ".*workOrder=" + ready.id,
    ),
  );
  await expect(
    shop.locator(".shop-job").filter({ hasText: "WO-1002" }),
  ).toContainText("Needs material");
  await expect(shop.getByRole("button", { name: /WO-1003/ })).toHaveCount(0);
  await button(shop, "View setup").click();
  await expect(button(shop, "Detailed")).toBeVisible();
  await button(shop, "Waiting 1").click();
  await expect(shop.locator(".shop-detail")).toHaveCount(0);
  await expect(shop.getByRole("button", { name: /WO-1001/ })).toHaveCount(0);
  await shop.getByRole("button", { name: /WO-1002/ }).click();
  await expect(
    shop.getByRole("link", { name: /Aluminum bar/ }),
  ).toHaveAttribute("href", new RegExp("materials=" + stockId));
  await button(shop, "Reserve 3 ft").click();
  await expect(
    shop.locator(".shop-job").filter({ hasText: "WO-1002" }),
  ).toContainText("Ready");
  await expect(shop).toContainText("3 reserved");
  await shop.getByRole("link", { name: /Completed/ }).click();
  await shop.getByRole("button", { name: /WO-1003/ }).click();
  await expect(shop).toContainText("1 accepted · 1 rejected");
  await shop.getByRole("link", { name: /^◷ In progress\s*\d+$/ }).click();
  await page
    .getByLabel("Assigned to")
    .selectOption({ label: "Mill (department)" });
  await button(shop, "Ready 2").click();
  await shop.getByRole("button", { name: /WO-1001/ }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await shop.getByRole("link", { name: "Open work order" }).click();
  await expect(
    page.getByRole("region", { name: "Work order WO-1001" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("Assigned to separates people, department queues and unassigned work", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { release, post } = await setup({ page, context, request, baseURL });
  const direct = await release(1);
  const queued = await release(1);
  const unassigned = await release(1);
  for (const [job, department, assigneeId] of [
    [direct, "", direct.operations[0].assigneeId],
    [queued, "Ryan", ""],
    [unassigned, "", ""],
  ])
    await post({
      action: "editWorkOrder",
      workOrderId: job.id,
      opId: job.operations[0].id,
      department,
      assigneeId,
    });
  await page.goto("/inventory.html#manufacturing");
  const shop = page.locator(".shop-page");
  const filter = page
    .locator(".inventory-heading")
    .getByRole("combobox", { name: "Assigned to" });
  const orders = shop.locator(".shop-job");
  await expect(shop.getByLabel("Department", { exact: true })).toHaveCount(0);
  await expect(filter).toHaveValue(direct.operations[0].assigneeId);
  await expect(orders).toHaveCount(1);
  await expect(orders).toContainText(direct.number);
  await filter.selectOption({ label: "Everyone" });
  await expect(orders).toHaveCount(3);
  await page.reload();
  await expect(orders).toHaveCount(3);
  await filter.selectOption({ label: "Wes" });
  await expect(orders).toHaveCount(0);
  await expect(shop).toContainText("Choose Everyone");
  for (const [label, job] of [
    ["Ryan", direct],
    ["Ryan (department)", queued],
    ["Unassigned", unassigned],
  ]) {
    await filter.selectOption({ label });
    await expect(orders).toHaveCount(1);
    await expect(orders).toContainText(job.number);
  }
  await filter.selectOption("");
  await expect(orders).toHaveCount(3);
});

test("Setup saves an owner and required material together and keeps the released job unchanged", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { release, stockId, inventory, errors } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  const job = await release(4);
  await page.goto("/inventory.html?setup=" + job.partId + "#manufacturing");
  const shop = page.locator(".shop-page");
  await expect(button(shop, "Detailed")).toBeVisible();
  await shop.locator("summary").click();
  const owner = shop.getByLabel("Manufacturing owner", { exact: true });
  await owner.selectOption({ label: "Wes" });
  const selected = await owner.inputValue();
  await shop.getByLabel("Required material").selectOption(stockId);
  await shop.getByLabel("Per piece").fill("1.5");
  await page.setViewportSize({ width: 390, height: 860 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await button(shop, "Save settings").click();
  await expect(shop.locator("summary")).toContainText("Wes");
  const state = await inventory();
  expect(state.manufacturingOwners).toEqual([
    expect.objectContaining({ partId: job.partId, personId: selected }),
  ]);
  expect(state.reorderMaterials).toEqual([
    expect.objectContaining({
      stockId: job.stockId,
      materialStockId: stockId,
      perPiece: 1.5,
    }),
  ]);
  expect(state.workOrders[0].operations[0].assignee).toBe("Ryan");
  await shop.locator("summary").click();
  await expect(shop.getByLabel("Per piece")).toHaveValue("1.5");
  await expect(owner.locator('option[value=""]')).toBeDisabled();
  await expect(shop).toContainText("Choose a replacement");
  for (const command of [
    { action: "setManufacturingOwner", partId: job.partId },
    { action: "setReorderMaterial", stockId: job.stockId, materialStockId: "" },
  ]) {
    const result = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        ...command,
        operationId: uid(),
        expectedRevision: state.revision,
        personId: "",
      },
    });
    expect(result.status()).toBe(400);
    expect((await result.json()).error).toContain(
      "replacement manufacturing owner",
    );
  }
  expect((await inventory()).revision).toBe(state.revision);
  await owner.selectOption({ label: "Wyatt" });
  await button(shop, "Save settings").click();
  await expect(shop.locator("summary")).toContainText("Wyatt");
  expect((await inventory()).workOrders[0].operations[0].assignee).toBe("Ryan");
  await shop.getByRole("link", { name: "Edit setup" }).click();
  await expect(
    page.locator('[data-section="manufacturing"] .setup-instructions'),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
test("To make preserves manual review and automatically releases to the manufacturing owner only after approval", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const { itemId } = await f.post({
    action: "saveItem",
    item: {
      sku: "EP",
      name: "End plate",
      projectId: f.project,
      itemId: f.itemId,
      unit: "pcs",
      initialQuantity: 4,
      minStock: 4,
      reorderQty: 4,
    },
  });
  const url = "/inventory.html?make=" + itemId + "#manufacturing";
  await page.goto(url);
  const shop = page.locator(".shop-page");
  await shop.getByRole("link", { name: "Review work order" }).click();
  await expect(page.getByLabel("Order quantity", { exact: true })).toHaveValue(
    "4",
  );
  const order = await f.post({
    action: "recordCustomerOrder",
    stockId: itemId,
    name: "Customer",
    source: "customer",
    reference: "PO-4",
    quantity: 1,
  });
  expect(order.workOrders).toHaveLength(0);
  await page.goto(url);
  await expect(
    shop.getByRole("link", { name: "Review work order" }),
  ).toHaveCount(0);
  await expect(shop).toContainText("manufacturing owner");
  await button(shop, "View setup").click();
  await shop.locator("summary").click();
  const owner = shop.getByLabel("Manufacturing owner", { exact: true });
  await owner.selectOption({ label: "Wes" });
  await shop.getByLabel("Required material").selectOption(f.stockId);
  await shop.getByLabel("Per piece").fill("1.5");
  await button(shop, "Save settings").click();
  await expect(shop.locator("summary")).toContainText("Wes");
  await shop.getByRole("link", { name: /Coming soon/ }).click();
  const person = page.locator(".inventory-heading").getByLabel("Assigned to");
  await expect(person.locator("option").first()).toHaveText("Everyone");
  await person.selectOption({ label: "Wes" });
  await expect(shop).toContainText("Release the part revision");
  const path = f.route + "/items/" + f.itemId;
  const change = async (action, data) =>
    f.write(
      path + action,
      (await f.read(f.route + "/state")).project.revision,
      data,
    );
  const { releaseId } = await change("/releases", {
    occurrenceId: f.occurrenceId,
    whatChanged: "Plate",
    whyChanged: "Fit",
    fileIds: [],
  });
  await page.reload();
  await expect(shop).toContainText("Review and approve");
  await button(shop, "Recheck release").click();
  await expect(page.locator("#inventory-notice")).toContainText(
    "Checked pending orders.",
  );
  expect((await f.inventory()).workOrders).toHaveLength(0);
  await change("/approvals", { releaseId, opId: f.opId, note: "Ready." });
  await page.reload();
  await expect(shop).toContainText("No parts are due");
  await expect(person.locator("option:checked")).toHaveText("Wes");
  await person.selectOption({ label: "Ryan" });
  await shop.getByRole("link", { name: /^◷ In progress\s*\d+$/ }).click();
  await expect(shop.getByRole("button", { name: /WO-1001/ })).toHaveCount(0);
  await page.getByLabel("Assigned to").selectOption({ label: "Everyone" });
  await shop.getByRole("button", { name: /WO-1001/ }).click();
  await expect(shop).toContainText("View Wes’s task");
  await expect(shop).toContainText("6 reserved");
  await expect(shop.locator(".shop-detail")).toContainText("Issue material");
  await shop.getByRole("link", { name: "Release settings" }).click();
  await expect(shop.getByLabel("Setup revision")).toHaveValue("release");
  await expect(button(shop, "Checklist")).toBeVisible();
  expect((await f.inventory()).workOrders).toHaveLength(1);
  expect(f.errors).toEqual([]);
});

test("Parts counts open orders across assignees and links to the exact part", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const first = await f.release(3),
    second = await f.release(1),
    closed = await f.release(2);
  const { team } = await f.inventory();
  const other = team.people.find((p) => p.name === "Wes");
  await f.post({
    action: "editWorkOrder",
    workOrderId: second.id,
    opId: second.operations[0].id,
    department: "Mill",
    assigneeId: other.id,
  });
  await f.post({
    action: "advanceWorkOrder",
    workOrderId: closed.id,
    opId: closed.operations[0].id,
    transition: "complete",
    good: 2,
  });
  await page.goto("/items.html");
  const list = page.locator("#items-list");
  const count = list.getByRole("link", { name: /^2 open work orders for/ });
  await expect(count).toBeVisible();
  await page
    .getByRole("button", { name: "Parts settings", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Columns", exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Open work orders", exact: true })
    .check();
  await page.locator("#items-columns-done").click();
  await expect(list.locator('[data-field="openOrders"] a')).toHaveText("2");
  await count.click();
  const rows = page.locator(".shop-job");
  await expect(page.getByLabel("Assigned to")).toHaveValue("");
  await expect(rows).toHaveCount(2);
  for (const job of [first, second])
    await expect(rows.filter({ hasText: job.number })).toHaveCount(1);
  await expect(page).toHaveURL(
    new RegExp("partId=" + first.partId + "&person=all#manufacturing"),
  );
  await expect(page.locator(".shop-page")).not.toContainText(closed.number);
  await expect(
    page.getByRole("link", { name: "Show all parts" }),
  ).toBeVisible();
  await page.goto("/inventory.html?job=" + second.id + "#manufacturing");
  await expect(
    page.locator(".shop-job:has(.shop-grid[aria-expanded=true])"),
  ).toContainText(second.number);
  await expect(page.getByLabel("Assigned to")).toHaveValue("");
  expect(f.errors).toEqual([]);
});

test("Default assignment follows the account's directory ID and unclaimed department work", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const direct = await f.release(3),
    queued = await f.release(4);
  await f.post({
    action: "editWorkOrder",
    workOrderId: queued.id,
    opId: queued.operations[0].id,
    department: "Mill",
    assigneeId: "",
  });
  const { team } = await f.inventory();
  const wes = team.people.find((p) => p.name === "Wes");
  await f.post({
    action: "editWorkOrder",
    workOrderId: direct.id,
    opId: direct.operations[0].id,
    department: "Mill",
    assigneeId: team.people.find((p) => p.name === "Wyatt").id,
  });
  for (const command of [
    { action: "departments", departments: ["Mill"] },
    { action: "setOwner", transferTo: wes.id },
  ]) {
    await f.write("/api/team", (await f.read("/api/team")).revision, {
      ...command,
      id: wes.id,
    });
  }
  await page.goto("/inventory.html#manufacturing");
  const rows = page.locator(".shop-job");
  await expect(page.getByLabel("Assigned to")).toHaveValue(wes.id);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(queued.number);
  const nav = page.getByRole("navigation", {
    name: "Work Orders",
    exact: true,
  });
  await rows
    .first()
    .getByRole("button", { name: /^Details for / })
    .click();
  await page.getByRole("link", { name: "View department task" }).click();
  await expect(page.locator("li.tasks-row")).toHaveCount(1);
  await expect(page.locator("li.tasks-row")).toContainText(queued.number);
  await nav.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByLabel("Assigned to")).toHaveValue(wes.id);
  await page.getByLabel("Assigned to").selectOption({ label: "Everyone" });
  await expect(rows).toHaveCount(2);
  await expect(page.locator(".shop-page")).toContainText(direct.number);
  expect(f.errors).toEqual([]);
});

test("Work order fields resize, move and follow the account without carrying over search or assignment", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const first = await f.release(2);
  await f.release(4);
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto("/inventory.html#manufacturing");
  const list = page.locator(".shop-list");
  const rows = list.locator(".shop-job");
  await expect(rows).toHaveCount(2);
  const search = page.getByRole("searchbox", { name: "Search work orders" });
  await search.fill(first.number);
  await expect(rows).toHaveCount(1);
  await button(page, "Columns").click();
  await page.getByRole("checkbox", { name: "Part name", exact: true }).check();
  await button(page, "Done").click();
  await expect(rows).toContainText("End plate");
  await button(list, "Work order number").press("Alt+ArrowLeft");
  await expect(list.locator("thead th").first()).toHaveAttribute(
    "data-field",
    "number",
  );
  const resize = list.getByRole("separator", {
    name: "Resize Part number column",
  });
  const initial = Number(await resize.getAttribute("aria-valuenow"));
  await resize.press("ArrowRight");
  await expect(resize).toHaveAttribute("aria-valuenow", String(initial + 16));
  await page.getByRole("checkbox", { name: "Thumbnails" }).check();
  await expect(rows.locator(".project-row-photo")).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Preview pane" }).check();
  await expect(
    page.getByRole("complementary", { name: "Work orders preview" }),
  ).toContainText(first.number);
  const endpoint = "/api/project-engine/directory-layout?directory=";
  await expect
    .poll(async () => (await f.read(endpoint + "work-orders")).layout)
    .toMatchObject({
      preview: true,
      thumbnails: true,
      columns: {
        widths: { part: initial + 16 },
        visible: expect.arrayContaining(["description"]),
      },
    });
  const saved = await f.read(endpoint + "work-orders");
  expect(saved.layout.columns.order[0]).toBe("number");
  expect(JSON.stringify(saved.layout)).not.toContain(first.number);
  expect((await f.read(endpoint + "orders")).layout).toBeNull();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(search).toHaveValue("");
  await expect(resize).toHaveAttribute("aria-valuenow", String(initial + 16));
  await expect(list.locator("thead th").first()).toHaveAttribute(
    "data-field",
    "number",
  );
  await rows
    .first()
    .getByRole("button", { name: /^Details for / })
    .press("Enter");
  await expect(page.locator(".shop-detail")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 790 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  expect(f.errors).toEqual([]);
});

test("Orders share directory controls and retain entered quantities without changing stock", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  for (const reference of ["S-15", "S-101"])
    await f.post({
      action: "recordCustomerOrder",
      source: "customer",
      name: "Metalworks",
      reference,
      stockId: f.stockId,
      quantity: 3,
    });
  const before = await f.inventory();
  await page.goto("/inventory.html#customer-orders");
  const rows = page.locator(".customer-entry");
  await expect(rows).toHaveCount(2);
  const row = rows.filter({ hasText: "S-15" });
  await row.locator("summary").click();
  await row.getByRole("tab", { name: "Shipping", exact: true }).click();
  const quantity = row.getByLabel("Ship qty", { exact: true });
  await quantity.fill("1");
  await button(page, "Columns").click();
  await page.getByRole("checkbox", { name: "Unit", exact: true }).check();
  await button(page, "Done").click();
  await expect(quantity).toHaveValue("1");
  await expect(row.locator("summary")).toContainText("ft");
  await button(page, "Reference").click();
  await expect(rows.first()).toContainText("S-15");
  await page.getByRole("checkbox", { name: "Group by status" }).check();
  await expect(page.locator(".project-catalog-group")).toContainText(
    "Reserved",
  );
  await page
    .getByRole("combobox", { name: "Orders view" })
    .selectOption("tiles");
  await button(page, "Bulk Select").click();
  await page.getByRole("checkbox", { name: "Select all filtered" }).check();
  await expect(page.locator(".bulk-count")).toHaveText("2 selected");
  await page.getByLabel("Search orders", { exact: true }).fill("S-15");
  await expect(page.locator(".bulk-count")).toHaveText("1 selected");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copiedReferences = text;
        },
      },
    });
  });
  await button(page, "Copy references").click();
  await expect(page.locator(".bulk-count")).toHaveText("References copied");
  expect(await page.evaluate(() => window.copiedReferences)).toBe("S-15");
  await button(page, "Done").click();
  await expect(page.locator("input.bulk-pick")).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await f.read("/api/project-engine/directory-layout?directory=orders"))
          .layout,
    )
    .toMatchObject({
      view: "tiles",
      grouped: true,
      columns: { visible: expect.arrayContaining(["unit"]) },
    });
  expect((await f.inventory()).revision).toEqual(before.revision);
  expect(f.errors).toEqual([]);
});

test("Part links in the queue and preview open the original definition independently of order details", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const order = await f.release(2);
  await page.goto("/inventory.html#manufacturing");
  const path =
    "/project.html?partId=" + order.partId + "&from=parts&show=details";
  const row = page.locator(".shop-job");
  const part = row.getByRole("link", { name: order.partNumber, exact: true });
  await expect(part).toHaveAttribute("href", path);
  await expect(row.locator("button a, a button")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Preview pane" }).check();
  await expect(
    page
      .locator(".project-preview")
      .getByRole("link", { name: order.partNumber, exact: true }),
  ).toHaveAttribute("href", path);
  const direct = row.getByRole("link", { name: order.number, exact: true });
  const jobPath = "/inventory.html?job=" + order.id + "&run=1#manufacturing";
  await expect(direct).toHaveAttribute("href", jobPath);
  await expect(
    page
      .locator(".project-preview")
      .getByRole("link", { name: order.number, exact: true }),
  ).toHaveAttribute("href", jobPath);
  await direct.click();
  await expect(
    page.getByRole("region", { name: "Work order " + order.number }),
  ).toBeVisible();
  await page.goBack();
  await part.click();
  await expect(page).toHaveURL(path);
  await expect(
    page.getByRole("heading", { name: /End plate/ }).first(),
  ).toBeVisible();
  expect(f.errors).toEqual([]);
});

test("A separate work order edits only its own summary, notes and actuals and links to the original part", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const first = await f.release(2);
  const second = await f.release(3);
  const original = (await f.read(f.route + "/state")).project.revision;
  await page.goto("/inventory.html#manufacturing");
  await page
    .locator(".shop-list")
    .getByRole("link", { name: first.number, exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp("inventory.*job=" + first.id + ".*#manufacturing"),
  );
  const editor = page.getByRole("region", {
    name: "Work order " + first.number,
    exact: true,
  });
  await expect(editor).toBeVisible();
  const summary = editor.getByRole("group", { name: "Work order details" });
  await expect(
    summary.getByRole("combobox", { name: "Assigned to" }),
  ).toBeVisible();
  await expect(
    editor.getByRole("combobox", { name: "Assigned to" }),
  ).toHaveCount(1);
  await summary.getByRole("combobox", { name: "Assigned to" }).fill("We");
  await summary.getByRole("option", { name: "Wes", exact: true }).click();
  await expect(editor.locator(".mfg-owner").first()).toContainText("Wes");
  await editor
    .getByLabel("Work order notes", { exact: true })
    .fill("Second shift");
  await editor
    .getByLabel("Work order operation notes", { exact: true })
    .fill("Check flatness");
  await button(editor, "Time & cost").click();
  await editor.getByLabel("Actual minutes", { exact: true }).fill("12.5");
  await editor.getByLabel("Actual cost", { exact: true }).fill("7.25");
  await button(editor, "General").click();
  await expect(
    editor.getByLabel("Work order operation notes", { exact: true }),
  ).toHaveValue("Check flatness");
  const saved = await f.inventory();
  const current = saved.workOrders.find((row) => row.id === first.id);
  expect(current.notes).toBe("Second shift");
  expect(current.operations[0]).toMatchObject({
    assignee: "Wes",
    note: "Check flatness",
    minutes: 12.5,
    actualCost: 7.25,
  });
  const other = saved.workOrders.find((row) => row.id === second.id);
  expect(other.operations[0]).toMatchObject({ assignee: "Ryan" });
  expect(other.notes || "").toBe("");
  expect((await f.read(f.route + "/state")).project.revision).toBe(original);
  await page.setViewportSize({ width: 320, height: 760 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);
  await editor
    .locator(".mfg-caption")
    .getByRole("link", { name: /End plate/ })
    .click();
  await expect(page).toHaveURL(
    new RegExp("partId=" + first.partId + "&from=parts&show=details"),
  );
  await expect(page.locator(".wo-dialog-host")).toHaveCount(0);
  expect(f.errors).toEqual([]);
});

test("Inline queue handoffs reset acknowledgment when the operator changes", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const job = await f.release(1);
  await page.goto("/inventory.html?person=all#manufacturing");
  const status = page.getByLabel("Status for " + job.number);
  await expect(status).toHaveValue("Assigned");
  await expect(status).toHaveCSS("color", "rgb(188, 41, 44)");
  await expect(status).toHaveCSS("font-weight", "400");
  await status.selectOption("Acknowledged");
  await expect(status).toHaveValue("Acknowledged");
  await status.selectOption("In progress");
  await expect(status).toHaveValue("In progress");
  await page.getByLabel("Operator for " + job.number).fill("We");
  await page
    .locator(".mfg-options")
    .getByRole("option", { name: "Wes", exact: true })
    .click();
  await expect
    .poll(
      async () => (await f.inventory()).workOrders[0].operations[0].assignee,
    )
    .toBe("Wes");
  await page.goto("/inventory.html?job=" + job.id + "&run=1#manufacturing");
  await expect(page.locator(".wo-facts dt")).toHaveText([
    "Part number",
    "Work order",
    "Current operation",
    "Status",
    "Assigned to",
    "Qty",
  ]);
  await expect(page.locator(".wo-status")).toHaveValue("Assigned");
  await expect(page.locator(".wo-status")).toHaveCSS("font-weight", "400");
  const panels = page.locator(".wo-panels");
  for (const width of [1280, 2400]) {
    await page.setViewportSize({ width, height: 850 });
    const boxes = await panels
      .locator(":scope > *")
      .evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().toJSON()),
      );
    expect(boxes).toHaveLength(4);
    for (const [i, box] of boxes.entries()) {
      expect(box.top).toBe(boxes[0].top);
      expect(box.height).toBe(boxes[0].height);
      expect(box.height).toBeLessThanOrEqual(230);
      if (i) expect(box.left).toBeGreaterThan(boxes[i - 1].right);
    }
    expect(
      await panels
        .locator(".wo-facts")
        .evaluate((el) => el.scrollHeight <= el.clientHeight),
    ).toBe(true);
  }
  expect(f.errors).toEqual([]);
});

test("A blank work order can teach future orders without sharing execution data", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const old = await f.release(1);
  const issue = async (extra) => {
    const result = await f.post({
      action: "releaseWorkOrder",
      projectId: f.project,
      itemId: f.itemId,
      occurrenceId: f.occurrenceId,
      projectRevision: (await f.read(f.route + "/state")).project.revision,
      quantity: 2,
      ...extra,
    });
    return result.workOrders.find((row) => row.id === result.workOrderId);
  };
  const job = await issue({ firstOperation: "Turn" });
  const id = job.id;
  await f.post({
    action: "editWorkOrder",
    workOrderId: id,
    opId: job.operations[0].id,
    note: "This lot only",
    minutes: 12,
    actualCost: 10,
    workStatus: "Acknowledged",
  });
  await page.goto("/inventory.html?job=" + id + "&run=1#manufacturing");
  const editor = page.locator(".wo-dialog-host");
  await button(editor, "Instructions").click();
  await button(editor, "Add instructions").click();
  await editor
    .getByLabel("Manufacturing instructions", { exact: true })
    .fill("Indicate soft jaws");
  await button(editor.locator("form"), "Done").click();
  const saved = async () =>
    (await f.inventory()).workOrders.find((row) => row.id === id);
  await expect
    .poll(async () => (await saved()).operations[0].details[0]?.value)
    .toBe("Indicate soft jaws");
  await button(editor, "Add setup").click();
  await expect(editor.getByLabel("Setup name")).toHaveValue("Setup 1");
  await button(editor, "Add operation").click();
  await editor.getByLabel("New operation").fill("Inspect");
  await button(editor, "Add to order").click();
  await expect(
    editor.getByLabel("Operation name", { exact: true }),
  ).toHaveValue("Inspect");
  await editor.getByRole("checkbox", { name: "Turn complete" }).click();
  await expect(
    editor.getByRole("checkbox", { name: "Turn complete" }),
  ).toBeChecked();
  await button(editor, "General").click();
  await editor.getByRole("checkbox", { name: "Inspect complete" }).click();
  const remove = editor.getByLabel("Remove Mill from the part");
  await expect(remove).not.toBeChecked();
  await remove.check();
  await button(editor, "Complete and update part instructions").click();
  await expect(editor).toHaveCount(0);
  const next = await issue({});
  expect(next.operations.map((op) => op.title)).toEqual(["Turn", "Inspect"]);
  expect(next.operations[0].details[0].value).toBe("Indicate soft jaws");
  expect(next.operations[0].setups[0].title).toBe("Setup 1");
  for (const key of ["note", "progress", "actualCost", "minutes", "workStatus"])
    expect(next.operations[0][key]).toBeUndefined();
  expect((await saved()).operations[0].note).toBe("This lot only");
  expect(
    (await f.inventory()).workOrders.find((row) => row.id === old.id)
      .operations,
  ).toEqual(old.operations);
  expect(f.errors).toEqual([]);
});

test("Work order header fits the list with saved widths and Status last", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const job = await f.release(1);
  const order = ["part", "number", "operation", "qty", "assigned", "status"];
  await page.route(
    "**/directory-layout?directory=work-orders",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.layout = {
        view: "details",
        thumbnails: true,
        columns: {
          order,
          visible: order,
          widths: Object.fromEntries(order.map((key) => [key, 208])),
        },
      };
      await route.fulfill({ response, json: data });
    },
  );
  await page.goto("/inventory.html#manufacturing");
  const list = page.locator(".shop-list");
  const status = list.getByLabel("Status for " + job.number);
  await expect(status).toBeVisible();
  for (const width of [1740, 1024, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    await expect
      .poll(() =>
        list.evaluate((el) => {
          const header = el.querySelector("table");
          const fields = el.querySelectorAll(".shop-job > [data-field]");
          return (
            el.scrollWidth === el.clientWidth &&
            Math.abs(header.offsetWidth - el.clientWidth) <= 1 &&
            Math.abs(
              fields[fields.length - 1].getBoundingClientRect().right -
                (el.getBoundingClientRect().left +
                  el.clientLeft +
                  el.clientWidth),
            ) <= 1 &&
            (el.clientWidth < 208 * fields.length ||
              Array.from(fields)
                .slice(0, -1)
                .every((cell) => cell.offsetWidth === 208)) &&
            Array.from(header.rows[0].cells).every(
              (cell, i) =>
                Math.abs(
                  cell.getBoundingClientRect().right -
                    fields[i].getBoundingClientRect().right,
                ) < 1,
            )
          );
        }),
      )
      .toBe(true);
  }
  await expect(status).toBeEnabled();
  await expect(
    list
      .locator(".shop-job .shop-grid")
      .evaluate((b) => getComputedStyle(b, "::after").content),
  ).resolves.toBe("none");
  await list.locator(".shop-job [data-field=operation]").click();
  await expect(page.locator(".shop-detail")).toBeVisible();
});

test("A queue click opens in place with live status, then Back saves notes before leaving", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const job = await f.release(2);
  await page.goto("/inventory.html?person=all#manufacturing");
  const link = page
    .locator(".shop-list")
    .getByRole("link", { name: job.number, exact: true });
  await expect(link).toBeVisible();
  const start = await page.evaluate(() => performance.timeOrigin);
  await f.post({
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
    workStatus: "In progress",
  });
  const calls = [];
  page.on("request", (request) => {
    const u = new URL(request.url());
    if (u.pathname.startsWith("/api/")) calls.push(u.pathname + u.search);
  });
  await link.click();
  const status = page.locator(".wo-facts .wo-status");
  await expect(status).toHaveValue("In progress");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start);
  expect(calls.filter((s) => s.includes("/state"))).toEqual([
    f.route + "/state?workOrderItem=" + job.itemId,
  ]);
  expect(calls).not.toContain("/api/inventory");
  const notes = page.getByLabel("Work order notes", { exact: true });
  await notes.fill("Keep on browser Back");
  await page.goBack();
  await expect(link).toBeVisible();
  await expect(page.getByLabel("Status for " + job.number)).toHaveValue(
    "In progress",
  );
  await page.goForward();
  await expect(notes).toHaveValue("Keep on browser Back");
  await page.route("**/api/inventory", (route) =>
    route.fulfill({ status: 409, json: { error: "Test conflict" } }),
  );
  await notes.fill("Do not lose this");
  await page.goBack();
  await expect(button(page, "Retry save")).toBeVisible();
  await expect(notes).toHaveValue("Do not lose this");
  await expect(page).toHaveURL(new RegExp("job=" + job.id));
  await page.unroute("**/api/inventory");
  await page.getByRole("link", { name: "Back to Open" }).click();
  await expect(link).toBeVisible();
  expect((await f.inventory()).workOrders[0].notes).toBe("Do not lose this");
  expect(f.errors).toEqual([]);
});

test("History can restore selected instructions and repeat a job without editing the record", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const job = await f.release(2);
  const op = job.operations[0];
  const workOrderId = job.id,
    opId = op.id;
  await f.post({
    action: "editWorkOrder",
    workOrderId,
    process: {
      steps: [
        {
          id: op.id,
          title: "Finish mill",
          details: [
            {
              id: uid(),
              kind: "procedure",
              value: "Check bore after finishing.",
            },
          ],
          setups: [],
        },
      ],
    },
  });
  await f.post({
    action: "editWorkOrder",
    workOrderId,
    opId,
    minutes: 18,
    note: "Lot only",
  });
  // An older editor can still try to rename a step after time is logged.
  // The API should explain the lock and preserve the operator's work.
  const before = await f.inventory();
  const conflict = await context.request.post("/api/inventory", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      action: "editWorkOrder",
      workOrderId,
      operationId: uid(),
      expectedRevision: before.revision,
      process: { steps: [op] },
    },
  });
  expect(conflict.status()).toBe(409);
  expect((await conflict.json()).error).toContain(
    "Keep started operations in place",
  );
  expect((await f.inventory()).revision).toBe(before.revision);
  await f.post({
    action: "advanceWorkOrder",
    workOrderId,
    opId,
    transition: "complete",
  });
  const saved = (await f.inventory()).workOrders[0];
  const current = await f.read(f.route + "/state");
  const getPlan = (state) =>
    state.items.find((row) => row.id === f.itemId).fields.manufacturing;
  const plan = getPlan(current);
  plan.operations.push({
    id: uid(),
    source: "in-house",
    title: "Inspect",
    details: [],
  });
  await f.write(
    f.route + "/items/" + f.itemId + "/manufacturing",
    current.project.revision,
    { occurrenceId: f.occurrenceId, plan },
    "PATCH",
  );
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/inventory.html?job=" + job.id + "&run=1#manufacturing");
  const editor = page.locator(".wo-dialog-host");
  await button(editor, "Restore manufacturing instructions").click();
  const review = editor.getByRole("group", {
    name: "Review manufacturing instructions",
  });
  await expect(review.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(button(review, "Save selected changes")).toBeDisabled();
  await review.getByLabel("Update Mill to Finish mill").check();
  await review.getByLabel(/Estimate 9 labor min/).check();
  await expect(review).toContainText("Future sequence · Finish mill → Inspect");
  // The revision, date and result must wrap even with wide system fonts.
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 780 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await button(review, "Save selected changes").click();
  await expect(editor).toContainText(
    "Part instructions updated for future orders",
  );
  const next = getPlan(await f.read(f.route + "/state"));
  expect(next.operations.map((op) => op.title)).toEqual([
    "Finish mill",
    "Inspect",
  ]);
  expect(next.operations[0].labor).toBe(9);
  expect(next.operations[0].note).toBeUndefined();
  await button(editor, "Create work order from history").click();
  await editor.getByLabel("Order quantity", { exact: true }).fill("4");
  await button(editor, "Release work order").click();
  await expect(editor.locator(".wo-facts")).toContainText("4 pcs");
  await expect(editor.locator(".wo-facts")).toContainText("WO-1002");
  const [old, repeat] = (await f.inventory()).workOrders;
  expect(old).toEqual(saved);
  expect(repeat.operations.map((op) => op.title)).toEqual(["Finish mill"]);
  expect(repeat.operations[0].note).toBeUndefined();
  expect(repeat.operations[0].progress).toBeUndefined();
  expect(getPlan(await f.read(f.route + "/state"))).toEqual(next);
  expect(f.errors).toEqual([]);
});

test("A finished order opens from the summary list with the notes and time recorded at close", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const job = await f.release(2);
  const update = async (text) => {
    const state = await f.read(f.route + "/state");
    const plan = state.items.find((row) => row.id === f.itemId).fields
      .manufacturing;
    plan.partNotes = text;
    plan.operations[0].partNotes = text + " step";
    await f.write(
      f.route + "/items/" + f.itemId + "/manufacturing",
      state.project.revision,
      { occurrenceId: f.occurrenceId, plan },
      "PATCH",
    );
  };
  await update("Saved at close");
  const command = { workOrderId: job.id, opId: job.operations[0].id };
  await f.post({
    action: "editWorkOrder",
    ...command,
    minutes: 13,
    actualCost: 6.5,
  });
  await f.post({
    action: "advanceWorkOrder",
    ...command,
    transition: "complete",
    good: 1,
  });
  await update("Next run only");
  const summary = (await f.read("/api/inventory?view=workflow")).workOrders[0];
  expect(summary.historySummary).toBe(true);
  expect(summary.historyNotes).toBeUndefined();
  await page.goto("/inventory.html?shop=done&person=all#manufacturing");
  await page.getByRole("link", { name: job.number, exact: true }).click();
  const editor = page.locator(".wo-dialog-host");
  await expect(editor.locator(".wo-panels")).toContainText("Saved at close");
  await expect(editor.locator(".wo-panels")).not.toContainText("Next run only");
  await expect(editor.locator(".wo-panels img")).toHaveCount(0);
  await expect(editor.locator(".wo-history-results")).toContainText(
    "1 of 2 accepted",
  );
  await expect(editor.locator(".wo-history-results")).toContainText("$6.50");
  await expect(
    editor.getByLabel("Part operation notes", { exact: true }),
  ).toHaveValue("Saved at close step");
  await page.reload();
  await expect(editor.locator(".wo-history-results")).toContainText("13 min");
  expect(f.errors).toEqual([]);
});

test("quote from stock and an open job without changing the ledger", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { stockId, errors, inventory, release } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const job = await release(2);
  const before = await inventory();
  await page.goto("/inventory.html#manufacturing");
  await button(page, "Quote lead time").click();
  await page.getByLabel("Part to quote").selectOption(stockId);
  await expect(page.locator(".quote-summary")).toContainText("1 ready now");
  await page.getByLabel("Quote quantity").fill("11");
  await expect(page.locator(".quote-summary")).toContainText("8 ready now");
  await expect(page.locator(".quote-summary")).toContainText(
    "Enter the supplier lead time",
  );
  await button(page, "Priority 1").click();
  await expect(button(page, "Priority 1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByText("What depends on this?", { exact: true }).click();
  await expect(
    page.getByText("No open orders linked to this stock."),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.goto("/inventory.html?job=" + job.id + "&run=1#manufacturing");
  await button(page, "What’s holding this up?").click();
  await expect(page.locator(".quote-summary")).toContainText(
    "Missing operation time",
  );
  expect((await inventory()).revision).toBe(before.revision);
  expect(errors).toEqual([]);
});
