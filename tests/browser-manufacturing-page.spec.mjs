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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Work Orders",
  );
  const shop = page.locator(".shop-page");
  const tabs = shop.getByRole("navigation", { name: "Work Orders" });
  await expect(tabs.getByRole("link")).toHaveText([
    /^To Make\s*\d+$/,
    /^Open\s*\d+$/,
    /^Completed\s*\d+$/,
    "Setup",
    "Operations",
    "Engineering",
  ]);
  const current = tabs.locator('[aria-current="page"]');
  await expect(current).toHaveText(/^Open/);
  await expect(
    shop.getByRole("link", { name: "Traceability" }),
  ).toHaveAttribute("href", "/inventory.html?shop=trace#manufacturing");
  await tabs.getByRole("link", { name: /^Completed/ }).click();
  await expect(page).toHaveURL("/inventory.html?shop=done#manufacturing");
  await page.reload();
  await expect(current).toHaveText(/^Completed/);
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
  await expect(shop.getByRole("button", { name: /WO-1002/ })).toContainText(
    "Needs material",
  );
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
  await expect(shop.getByRole("button", { name: /WO-1002/ })).toContainText(
    "Ready",
  );
  await expect(shop).toContainText("3 reserved");
  await shop.getByRole("link", { name: /Completed/ }).click();
  await shop.getByRole("button", { name: /WO-1003/ }).click();
  await expect(shop).toContainText("1 accepted · 1 rejected");
  await shop.getByRole("link", { name: /^Open\s*\d+$/ }).click();
  await shop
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
  const filter = shop.getByRole("combobox", { name: "Assigned to" });
  const orders = shop.locator("button.shop-grid");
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
  await shop.getByRole("link", { name: /To Make/ }).click();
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
  await shop.getByRole("link", { name: /^Open\s*\d+$/ }).click();
  await expect(shop.getByRole("button", { name: /WO-1001/ })).toHaveCount(0);
  await shop.getByLabel("Assigned to").selectOption({ label: "Everyone" });
  await shop.getByRole("button", { name: /WO-1001/ }).click();
  await expect(shop).toContainText("View Wes’s task");
  await expect(shop).toContainText("6 reserved");
  await shop.getByRole("link", { name: "Setup" }).click();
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
  await page.locator("#items-columns").click();
  await page
    .getByRole("checkbox", { name: "Open work orders", exact: true })
    .check();
  await page.locator("#items-columns-done").click();
  await expect(list.locator('[data-field="openOrders"] a')).toHaveText("2");
  await count.click();
  const rows = page.locator("button.shop-grid");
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
    page.locator("button.shop-grid[aria-expanded=true]"),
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
  const rows = page.locator("button.shop-grid");
  await expect(page.getByLabel("Assigned to")).toHaveValue(wes.id);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(queued.number);
  const nav = page.getByRole("navigation", {
    name: "Work Orders",
    exact: true,
  });
  await nav.getByRole("link", { name: "Operations" }).click();
  await expect(page.locator("li.tasks-row")).toHaveCount(1);
  await expect(page.locator("li.tasks-row")).toContainText(queued.number);
  await nav.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByLabel("Assigned to")).toHaveValue(wes.id);
  await page.getByLabel("Assigned to").selectOption({ label: "Everyone" });
  await expect(rows).toHaveCount(2);
  await expect(page.locator(".shop-page")).toContainText(direct.number);
  expect(f.errors).toEqual([]);
});
