import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });

async function fixture({ page, context, request, baseURL }, outside = false) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path) => {
    const result = await api.get(path);
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const write = async (path, expectedRevision, data, method = "POST") => {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const team = await read("/api/team");
  const { addedId: vendorId } = outside
    ? await write("/api/team", team.revision, {
        kind: "vendors",
        action: "add",
        name: "Foothill Metals",
      })
    : {};
  const step = (title, person) => ({
    id: crypto.randomUUID(),
    title,
    source: "in-house",
    details: [],
    assignee: person,
    assigneeId: team.people.find((p) => p.name === person).id,
  });
  const operations = [
    outside
      ? {
          ...step("Order material", "Ryan"),
          source: "outside",
          vendor: "Foothill Metals",
          vendorId,
          partCost: 12,
        }
      : step("Mill", "Ryan"),
    step("Inspect", "Wes"),
  ];
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  const created = await write(base, null, { name: "Parallel production" });
  const { itemId, occurrenceId } = await write(
    base + "/items",
    created.revision,
    {
      details: { name: "Bearing mount", fields: { supply: "made" } },
    },
  );
  const savePlan = async () =>
    write(
      base + "/items/" + itemId + "/manufacturing",
      (await read(base + "/state")).project.revision,
      {
        occurrenceId,
        plan: {
          workOrders: true,
          operations,
          builds: [],
          quantity: null,
          rate: null,
        },
      },
      "PATCH",
    );
  await savePlan();
  const inventory = () => read("/api/inventory");
  const ready = async () =>
    (await read("/api/tasks")).tasks
      .filter((task) => task.itemId === itemId && task.bucket === "ready")
      .map((task) => task.title)
      .sort();
  const view = page.locator('details[data-section="manufacturing"]');
  const dialog = page.locator(".shop-workspace .wo-dialog-host .mfg-workbook");
  const chain = dialog.locator(".mfg-chain-row .mfg-reveal");
  const finish = dialog.locator(
    '.mfg-chain-row[aria-current="step"] .mfg-state input[type=checkbox]',
  );
  const show = async () => {
    await page.goto(
      "/project.html?" +
        new URLSearchParams({
          project,
          item: itemId,
          occurrence: occurrenceId,
        }),
    );
    await expect(view).toBeAttached();
    if ((await view.getAttribute("open")) === null)
      await view.locator(":scope > summary").click();
    await expect(button(view, "Create work order from part")).toBeVisible();
  };
  const expectOrder = async (number) => {
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(number);
    await expect(view).toHaveCount(0);
    await expect(page).toHaveURL(
      /\/inventory\.html\?job=[a-f0-9-]+&run=1.*#manufacturing$/,
    );
  };
  const release = async (number, quantity) => {
    await button(view, "Create work order from part").click();
    await view
      .getByLabel("Order quantity", { exact: true })
      .fill(String(quantity));
    await button(view, "Release work order").click();
    await expectOrder(number);
    await expect(chain.first()).toHaveAttribute("aria-expanded", "true");
  };
  const close = async () => {
    const back = page.getByRole("link", { name: "Back to part", exact: true });
    await expect(back).toBeVisible();
    const origin = await back.getAttribute("href");
    await button(dialog, "Done").click();
    await expect(page).toHaveURL(origin);
    await expect(view).toHaveJSProperty("open", true);
    await expect(dialog).toHaveCount(0);
  };
  const open = async (number) => {
    await button(view, "Open " + number).click();
    await expectOrder(number);
  };
  await show();
  return {
    project,
    itemId,
    base,
    read,
    write,
    occurrenceId,
    view,
    dialog,
    chain,
    open,
    close,
    finish,
    release,
    show,
    ready,
    inventory,
    operations,
    savePlan,
    errors,
  };
}

test("Idle setup produces no work. Concurrent orders keep separate operations, assignments and finished stock", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const f = await fixture({ page, context, request, baseURL });
  const { view, dialog, chain, finish, ready, inventory } = f;
  const setup = view.locator(".mfg-operation");
  await expect(setup).toHaveCount(2);
  await expect(setup.first()).toContainText("Mill");
  await expect(
    view.locator(
      ".mfg-operation .mfg-state:visible, .mfg-operation .mfg-owner:visible",
    ),
  ).toHaveCount(0);
  await button(view, "Operation 1, Mill").click();
  const plan = view.getByRole("region", { name: "Manufacturing setup" });
  await expect(plan).toBeVisible();
  await expect(plan.locator(".mfg-state input[type=checkbox]")).toHaveCount(0);
  await expect(button(plan, "Complete")).toBeHidden();
  await button(plan, "Done").click();
  expect(await ready()).toEqual([]);
  await f.release("WO-1001", 5);
  await finish.click();
  await expect(chain.last()).toHaveAttribute("aria-expanded", "true");
  await expect(chain.last()).toContainText("Inspect");
  await f.close();

  // A routing edit applies to future releases only.
  f.operations[1].title = "Final inspection";
  await f.savePlan();
  await f.show();
  await f.release("WO-1002", 3);
  await expect(chain.last()).toContainText("Final inspection");
  const assignee = dialog.getByLabel("Assigned to", { exact: true });
  await assignee.fill("Wy");
  await dialog.getByRole("option", { name: "Wyatt", exact: true }).click();
  await expect(chain.first()).toContainText("Wyatt");
  await expect(
    dialog.getByLabel("Actual minutes", { exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByLabel("Actual cost", { exact: true })).toHaveCount(
    0,
  );
  await button(dialog, "Time & cost").click();
  await dialog.getByLabel("Actual minutes", { exact: true }).fill("12");
  await dialog.getByLabel("Actual cost", { exact: true }).fill("4.25");
  await dialog.getByLabel("Actual cost", { exact: true }).blur();
  await expect
    .poll(
      async () =>
        (await inventory()).workOrders.find((job) => job.number === "WO-1002")
          .operations[0],
    )
    .toMatchObject({ minutes: 12, actualCost: 4.25 });
  await expect(chain.first()).toContainText("Wyatt");
  await f.close();
  expect(await ready()).toEqual(["Inspect", "Mill"]);
  const before = await inventory();
  expect(before.items[0]).toMatchObject({
    onHand: 0,
    inProduction: 8,
    projected: 8,
  });
  expect(before.workOrders).toHaveLength(2);
  const operation = (number) =>
    before.workOrders.find((row) => row.number === number).operations[0];
  expect(operation("WO-1001").assignee).toBe("Ryan");
  expect(operation("WO-1002")).toMatchObject({
    assignee: "Wyatt",
    minutes: 12,
    actualCost: 4.25,
  });
  const ids = before.workOrders.flatMap((job) =>
    job.operations.map((op) => op.id),
  );
  expect(new Set(ids).size).toBe(4);
  await view.screenshot({
    path: info.outputPath("overlapping-work-orders.png"),
  });

  await f.open("WO-1001");
  await expect(chain.last()).toContainText("Inspect");
  await expect(chain.last()).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByLabel("Good quantity", { exact: true })).toHaveValue(
    "5",
  );
  await finish.click();
  await expect(dialog).toBeHidden();
  await expect(view).toHaveJSProperty("open", true);
  expect(await ready()).toEqual(["Mill"]);
  const after = await inventory();
  expect(after.items[0]).toMatchObject({
    onHand: 5,
    inProduction: 3,
    projected: 8,
  });
  expect(after.movements).toHaveLength(1);
  const history = view
    .locator("summary")
    .filter({ hasText: "Production history" });
  await expect(history).toBeVisible();
  await expect(button(view, "Open WO-1001")).toBeHidden();
  await history.click();
  await f.open("WO-1001");
  await expect(finish).toBeHidden();
  await expect(
    dialog.getByRole("checkbox", { name: "Mill complete" }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("checkbox", { name: "Mill complete" }),
  ).toBeDisabled();
  await f.close();

  await f.open("WO-1002");
  await expect(chain.first()).toHaveAttribute("aria-expanded", "true");
  await finish.click();
  await expect(chain.last()).toHaveAttribute("aria-expanded", "true");
  await dialog.getByLabel("Good quantity", { exact: true }).fill("2");
  await finish.click();
  await expect(dialog).toBeHidden();
  await expect(view).toHaveJSProperty("open", true);
  expect(await ready()).toEqual([]);
  const done = await inventory();
  expect(done.items[0]).toMatchObject({
    onHand: 7,
    inProduction: 0,
    projected: 7,
  });
  expect(done.movements).toHaveLength(2);
  expect(f.errors).toEqual([]);
});

test("Old project links open the exact standalone order and operation and return to their placement", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  const original = new URL(page.url());
  await f.release("WO-1001", 2);
  const [job] = (await f.inventory()).workOrders;
  await expect(f.dialog.locator(".mfg-caption a")).toHaveAttribute(
    "href",
    "/project.html?partId=" + job.partId + "&from=parts&show=details",
  );
  await expect(f.dialog.locator(".mfg-caption a")).toContainText(
    job.partNumber,
  );
  const legacy = new URL(original);
  legacy.searchParams.set("workOrder", job.id);
  legacy.searchParams.set("operation", job.operations[1].id);
  await page.goto(legacy.href);
  await expect(f.chain.last()).toHaveAttribute("aria-expanded", "true");
  const order = new URL(page.url());
  expect(order.pathname).toBe("/inventory.html");
  expect(order.searchParams.get("job")).toBe(job.id);
  expect(order.searchParams.get("operation")).toBe(job.operations[1].id);
  await page.getByRole("link", { name: "Back to part", exact: true }).click();
  await expect(button(f.view, "Open WO-1001")).toBeVisible();
  original.searchParams.set("show", "manufacturing");
  await expect(page).toHaveURL(original.href);
  await expect(f.dialog).toHaveCount(0);
  expect((await f.inventory()).workOrders).toEqual([job]);
});

test("Shared material PO receipts release only the selected work order and never add finished parts", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  const { dialog, finish, inventory } = f;
  await f.release("WO-1001", 2);
  await f.close();
  await f.release("WO-1002", 4);
  await button(dialog, "Purchase order").click();
  const po = dialog.locator(".route-po");
  await expect(button(po, "Create PO")).toHaveCount(0);
  await expect(po).toContainText("PO-1001");
  await expect(po).toContainText("WO-1001");
  await expect(po).toContainText("WO-1002");
  await button(po, "Review PO").click();
  await button(po, "Place order").click();
  await expect(button(po, "Receive items")).toBeVisible();
  await expect(finish).toBeDisabled();
  for (const delivered of [1, 3]) {
    await button(po, "Receive items").click();
    await expect(po.getByLabel(/Receive .*WO-1001/)).toHaveValue("");
    await po.getByLabel(/Receive .*WO-1002/).fill(String(delivered));
    await button(po, "Record receipt").click();
    await expect(button(po, "Record receipt")).toBeHidden();
    if (delivered === 1) await expect(finish).toBeDisabled();
  }
  await expect(finish).toBeEnabled();
  await finish.click();
  await expect(f.chain.last()).toHaveAttribute("aria-expanded", "true");
  await f.close();
  await f.open("WO-1001");
  await expect(f.chain.first()).toHaveAttribute("aria-expanded", "true");
  await expect(finish).toBeDisabled();
  const state = await inventory();
  expect(state.items[0]).toMatchObject({
    onHand: 0,
    inProduction: 6,
    projected: 6,
  });
  expect(state.movements).toHaveLength(0);
  const [order] = state.orders;
  expect(order.status).toBe("partial");
  expect(order.lines).toHaveLength(2);
  for (const job of state.workOrders) {
    const received = job.number === "WO-1002";
    expect(
      order.lines.find((line) => line.workOrderId === job.id).received,
    ).toBe(received ? 4 : 0);
    expect(job.operations[0].progress.stage).toBe(
      received ? "completed" : "ordered",
    );
  }
  expect(f.errors).toEqual([]);
});

test("Reorder point accounts for committed work and proposes a new order only when uncovered", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  const { inventory, view, dialog } = f;
  await page.goto(
    "/inventory.html?" +
      new URLSearchParams({
        project: f.project,
        item: f.itemId,
        unit: "pcs",
      }),
  );
  const stock = page.getByRole("dialog", { name: "Add item" });
  for (const [name, n] of [
    ["Opening quantity", 12],
    ["Committed demand", 2],
    ["Reorder point", 10],
    ["Reorder quantity", 25],
  ])
    await stock.getByLabel(name, { exact: true }).fill(String(n));
  await button(stock, "Add item").click();
  const review = page.getByRole("link", {
    name: "Review work order",
    exact: true,
  });
  await expect(review).toBeVisible();
  await review.click();
  await expect(view.getByLabel("Order quantity", { exact: true })).toHaveValue(
    "25",
  );
  const proposed = await inventory();
  expect(proposed.workOrders).toHaveLength(0);
  expect(proposed.items[0]).toMatchObject({
    onHand: 12,
    projected: 10,
    inProduction: 0,
    needsReorder: true,
  });
  await button(view, "Release work order").click();
  await expect(dialog).toContainText("WO-1001");
  await f.close();
  const released = await inventory();
  expect(released.workOrders[0].fromParts).toBe(true);
  expect(released.workOrders[0].partId).toEqual(released.items[0].partId);
  expect(released.items[0]).toMatchObject({
    onHand: 12,
    inProduction: 25,
    projected: 35,
    needsReorder: false,
  });
  await f.show();
  await expect(button(view, "Review work order")).toBeHidden();
  await f.open("WO-1001");
  await button(dialog, "Cancel work order").click();
  await button(dialog, "Keep order").click();
  await expect(f.finish).toBeEnabled();
  await button(dialog, "Cancel work order").click();
  await button(dialog, "Confirm cancellation").click();
  await expect(dialog).toBeHidden();
  await expect(button(view, "Review work order")).toBeVisible();
  const cancelled = await inventory();
  expect(cancelled.items[0]).toMatchObject({
    onHand: 12,
    inProduction: 0,
    projected: 10,
    needsReorder: true,
  });
  expect(cancelled.workOrders[0].cancelledAt).toBeTruthy();
  expect(cancelled.movements).toEqual(proposed.movements);
  expect(await f.ready()).toEqual([]);
  expect(f.errors).toEqual([]);
});

test("Department queues and direct assignments stay independent across work orders and task filters", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ page, context, request, baseURL });
  await f.release("WO-1001", 4);
  await expect(f.dialog.getByLabel("Department", { exact: true })).toHaveCount(
    0,
  );
  await f.dialog.getByLabel("Assigned to", { exact: true }).fill("mi");
  await f.dialog
    .getByRole("option", { name: "Mill (department)", exact: true })
    .click();
  await expect(f.chain.first()).toContainText("Mill queue");
  await f.close();
  await f.release("WO-1002", 3);
  await f.close();
  await page.goto("/tasks.html");
  const rows = page.locator("li.tasks-row");
  const department = page.getByRole("combobox", {
    name: "Department",
    exact: true,
  });
  const person = page.getByRole("combobox", { name: "Person", exact: true });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("In queue");
  await page.locator("#task-filter").click();
  await department.fill("mi");
  await department.press("ArrowDown");
  await department.press("Enter");
  await expect(department).toHaveValue("Mill");
  await expect(rows).toHaveCount(1);
  await person.fill("Ryan");
  await expect(rows).toHaveCount(0);
  await person.fill("Unassigned");
  await person.press("Enter");
  await expect(rows).toHaveCount(1);
  await button(page, "Clear filters").click();
  await rows.first().locator(".tasks-summary").click();
  await button(rows.first(), "Assign person").click();
  const route = page.getByRole("form", { name: "Assign Mill" });
  await expect(button(route, "Through department")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await route.getByLabel("Assignment person").selectOption({ label: "Wyatt" });
  await button(route, "Save assignment").click();
  await expect(rows.first()).toContainText("Wyatt");
  await expect(rows.last()).toContainText("Ryan");
  await person.fill("wya");
  await expect(rows).toHaveCount(1);
  await person.press("Enter");
  await department.fill("Mill");
  await department.press("Enter");
  await page.screenshot({ path: info.outputPath("task-department.png") });
  await expect(rows.first()).toHaveAttribute(
    "data-task-id",
    (await f.inventory()).workOrders.find((o) => o.number === "WO-1001")
      .operations[0].id,
  );
  await button(rows.first(), "Edit assignment").click();
  await button(route, "Direct to person").click();
  await button(route, "Save assignment").click();
  await expect(rows).toHaveCount(0);
  await department.clear();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Direct");
  await page.setViewportSize({ width: 320, height: 720 });
  await button(rows.first(), "Edit assignment").click();
  await button(route, "Through department").click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  expect(f.errors).toEqual([]);
});

test("an archived project keeps work accessible and starts new production only through Parts", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  await f.release("WO-1001", 1);
  await f.close();
  const api = context.request;
  const path = "/api/project-engine/projects/" + f.project;
  const before = await (await api.get(path + "/state")).json();
  const { partId } = before.libraryItems.find(
    (item) => item.itemId === f.itemId,
  );
  const response = await api.post(path + "/archive", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: before.project.revision,
      archived: true,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await page.reload();
  await expect(f.view).toBeAttached();
  if ((await f.view.getAttribute("open")) === null)
    await f.view.locator(":scope > summary").click();
  await expect(f.view).toContainText("Start new work from Parts.");
  await expect(button(f.view, "Create work order from part")).toBeHidden();
  await f.open("WO-1001");
  await f.close();
  await page.goto("/project.html?partId=" + partId + "&from=parts");
  await expect(f.view).toBeAttached();
  if ((await f.view.getAttribute("open")) === null)
    await f.view.locator(":scope > summary").click();
  await f.release("WO-1002", 2);
  await button(f.dialog, "Purchase order").click();
  const po = f.dialog.locator(".route-po");
  await expect(po).toContainText("PO-1002");
  await button(po, "Review PO").click();
  await button(po, "Place order").click();
  await button(po, "Receive items").click();
  await po.getByLabel(/Receive .*WO-1002/).fill("2");
  await button(po, "Record receipt").click();
  await expect(f.finish).toBeEnabled();
  const state = await f.inventory();
  expect(state.items).toHaveLength(1);
  expect(state.items[0].partId).toBe(partId);
  expect(state.workOrders[1].fromParts).toBe(true);
  expect(state.orders[0].status).toBe("draft");
  expect(state.orders[1].lines[0]).toMatchObject({
    partId,
    workOrderId: state.workOrders[1].id,
    received: 2,
  });
  expect(f.errors).toEqual([]);
});

test("Approved release remains available after emptying the draft and opens its frozen design", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, request, context, baseURL });
  const { view, base, read, write, operations, occurrenceId } = f;
  const path = base + "/items/" + f.itemId;
  await expect(view.locator(".wo-bar")).toContainText("Prototype · Draft A");
  const { releaseId } = await write(
    path + "/releases",
    (await read(base + "/state")).project.revision,
    {
      occurrenceId,
      whatChanged: "Set the bore.",
      whyChanged: "Fit the bearing.",
      fileIds: [],
    },
  );
  const saved = operations.splice(0);
  await f.savePlan();
  await f.show();
  await expect(button(view, "Create work order from part")).toBeDisabled();
  await expect(view.locator(".wo-bar")).toContainText(
    "Review the released operations",
  );
  for (const op of saved)
    await write(
      path + "/approvals",
      (await read(base + "/state")).project.revision,
      { releaseId, opId: op.id, note: "Ready." },
    );
  await f.show();
  await expect(view.locator(".mfg-operation")).toHaveCount(0);
  await expect(button(view, "Create work order from part")).toBeEnabled();
  await f.release("WO-1001", 4);
  await expect(f.chain.first()).toContainText("Mill");
  const link = f.dialog.getByRole("link", { name: "Released Rev A" });
  await expect(link).toHaveAttribute(
    "href",
    new RegExp("partId=.+&release=" + releaseId),
  );
  const [design] = await Promise.all([
    context.waitForEvent("page"),
    link.click(),
  ]);
  await expect(
    design.getByText("Set the bore.", { exact: true }),
  ).toBeVisible();
  await expect(button(design, "Edit part details")).toHaveCount(0);
  await design.close();
  const [job] = (await f.inventory()).workOrders;
  expect(job.releaseId).toEqual(releaseId);
  expect(job.releaseLevel).toEqual(1);
  await f.close();
  expect(f.errors).toEqual([]);
});

async function issue(f, whatChanged) {
  return f.write(
    f.base + "/items/" + f.itemId + "/releases",
    (await f.read(f.base + "/state")).project.revision,
    {
      occurrenceId: f.occurrenceId,
      whatChanged,
      whyChanged: "Fit the bearing.",
      fileIds: [],
    },
  );
}

async function review(f, releaseId, index, status, changes = {}) {
  return f.write(
    f.base + "/items/" + f.itemId + "/approvals",
    (await f.read(f.base + "/state")).project.revision,
    { releaseId, opId: f.operations[index].id, status, ...changes },
  );
}

test("a deferred inspection holds only inspection and opens the right operation review", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ page, context, request, baseURL });
  const { view, dialog, finish } = f;
  const { releaseId } = await issue(f, "New inspection sequence");
  await review(f, releaseId, 0, "unchanged");
  await review(f, releaseId, 1, "deferred");
  await page.setViewportSize({ width: 390, height: 850 });
  await f.show();
  const holds = view.locator(".wo-holds");
  await holds.locator("summary").click();
  await expect(holds).toContainText("Deferred until manufacture");
  await button(page, "Create work order").click();
  await expect(view.getByLabel(/Keep these operations/)).not.toBeChecked();
  await button(view, "Release with holds").click();
  await expect(dialog).toBeHidden();
  expect((await f.inventory()).workOrders).toHaveLength(0);
  await view.getByLabel(/Keep these operations/).check();
  await button(view, "Release with holds").click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: "Inspect complete" }),
  ).toBeDisabled();
  await finish.click();
  await expect(f.chain.last()).toHaveAttribute("aria-expanded", "true");
  await expect(finish).toBeDisabled();
  const target = new RegExp(
    "view=reviews.*releaseId=" + releaseId + "&opId=" + f.operations[1].id,
  );
  await expect(
    dialog.getByRole("link", { name: "Revision Reviews" }),
  ).toHaveAttribute("href", target);
  await dialog.screenshot({
    path: info.outputPath("inspection-hold-mobile.png"),
  });
  const tasks = await context.newPage();
  await tasks.goto("/tasks.html?person=all");
  await button(tasks, "Waiting").click();
  await tasks.locator(".tasks-summary").first().click();
  await expect(
    tasks
      .locator("li.tasks-row")
      .getByRole("link", { name: "Revision Reviews" }),
  ).toHaveAttribute("href", target);
  await tasks.close();
  await review(f, releaseId, 1, "approved", {
    instructionText: "Check both ends.",
    expectedInstructionLevel: 1,
  });
  await button(dialog, "Refresh order").click();
  await expect(finish).toBeEnabled();
  await expect(dialog).toContainText("Instructions B");
  await expect(dialog).toContainText("Check both ends.");
  await finish.click();
  await expect(dialog).toBeHidden();
  expect((await f.inventory()).workOrders[0].good).toBe(1);
  expect(f.errors).toEqual([]);
});

test("decisions keep active work on its issued design and scrap only the selected job", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ page, context, request, baseURL });
  const { dialog, view, finish } = f;
  const { releaseId } = await issue(f, "First issue");
  for (const i of [0, 1]) await review(f, releaseId, i, "approved");
  await f.show();
  await f.release("WO-1001", 2);
  await f.close();
  await f.release("WO-1002", 3);
  await f.close();
  await issue(f, "Move the bearing seat");
  await page.goto("/tasks.html");
  await button(page, "Waiting").click();
  const opId = (await f.inventory()).workOrders.find(
    (o) => o.number === "WO-1001",
  ).operations[0].id;
  const decision = page.locator('[data-task-id="' + opId + '"]');
  await decision.locator(".tasks-summary").click();
  await decision.getByRole("link", { name: "Review decision" }).click();
  await expect(dialog).toContainText("Move the bearing seat");
  await expect(finish).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("release-decision.png") });
  const decide = async (initial, value, note) => {
    await button(
      dialog,
      initial ? "Record decision" : "Change decision",
    ).click();
    await dialog.getByLabel("Work decision").selectOption(value);
    await dialog.getByLabel("Decision reason").fill(note);
    await button(
      dialog,
      value === "scrap" ? "Confirm scrap of 3 pcs" : "Save decision",
    ).click();
    if (value !== "scrap")
      await expect(dialog.locator("div.wo-decision")).toContainText(note);
  };
  await decide(true, "stop", "Check material.");
  await expect(finish).toBeDisabled();
  await decide(false, "rework", "Deburr the second face.");
  await expect(finish).toBeDisabled();
  await decide(false, "continue", "Second face checked.");
  await expect(finish).toBeEnabled();
  await expect(dialog).toContainText("Decision history (3)");
  await expect(
    dialog.locator('[aria-label="Work order details"]'),
  ).toContainText("Released Rev A");
  // This order was opened from the decision queue, without a part backlink.
  await button(dialog, "Done").click();
  await expect(dialog).toBeHidden();
  await f.show();
  await f.open("WO-1002");
  await decide(true, "scrap", "No machining allowance.");
  await expect(dialog).toBeHidden();
  const state = await f.inventory();
  expect(state.workOrders[0].releaseId).toBe(releaseId);
  expect(state.workOrders[1].good).toBe(0);
  expect(state.items[0]).toMatchObject({ onHand: 0, inProduction: 2 });
  await button(view, "Create on hold").click();
  await view.getByLabel(/Keep these operations/).check();
  await button(view, "Release with holds").click();
  await expect(dialog).toContainText("WO-1003");
  await expect(finish).toBeDisabled();
  expect(f.errors).toEqual([]);
});

test("a shared PO can still receive the released line while a second job waits for its revision decision", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  const { dialog } = f;
  await f.release("WO-1001", 2);
  await f.close();
  await f.release("WO-1002", 3);
  await button(dialog, "Purchase order").click();
  const po = dialog.locator(".route-po");
  await expect(button(po, "Create PO")).toHaveCount(0);
  await expect(po).toContainText("PO-1001");
  await expect(po).toContainText("WO-1001");
  await expect(po).toContainText("WO-1002");
  await button(po, "Review PO").click();
  await button(po, "Place order").click();
  await expect(button(po, "Receive items")).toBeVisible();
  await f.close();
  await issue(f, "New stock size");
  await f.show();
  await f.open("WO-1002");
  await button(dialog, "Purchase order").click();
  await expect(button(po, "Receive items")).toBeHidden();
  await button(dialog, "General").click();
  await button(dialog, "Record decision").click();
  await dialog.getByLabel("Work decision").selectOption("continue");
  await dialog
    .getByLabel("Decision reason")
    .fill("Original stock sufficient for this job.");
  await button(dialog, "Save decision").click();
  await expect(button(dialog, "Change decision")).toBeVisible();
  await button(dialog, "Purchase order").click();
  await button(po, "Receive items").click();
  await expect(po.getByLabel(/Receive .*WO-1001/)).toHaveCount(0);
  await expect(po.getByLabel(/Receive .*WO-1002/)).toBeVisible();
  await button(po, "Fill remaining").click();
  await button(po, "Record receipt").click();
  await expect(f.finish).toBeEnabled();
  const [order] = (await f.inventory()).orders;
  expect(order.status).toBe("partial");
  await page.goto("/inventory.html?order=" + order.id + "#orders");
  await expect(page.locator(".purchase-table")).toContainText("On hold");
  await expect(button(page, "Receive items")).toBeHidden();
  expect(f.errors).toEqual([]);
});

test("A project shortage proposes a job without a reorder point and rechecks the plan at release", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, request, context, baseURL });
  const inventory = "/api/inventory";
  const stock = await f.write(inventory, (await f.inventory()).revision, {
    action: "saveItem",
    item: {
      name: "Bearing mount",
      sku: "BM-01",
      projectId: f.project,
      itemId: f.itemId,
      unit: "pcs",
      committed: 4,
    },
  });
  const planning = "/inventory.html#planning";
  await page.goto(planning);
  const make = page.getByRole("link", { name: "Make 5 pcs", exact: true });
  await expect(make).toBeVisible();
  const url = await make.getAttribute("href");
  await make.click();
  const input = f.view.getByLabel("Order quantity", { exact: true });
  await expect(input).toHaveValue("5");
  await button(f.view, "Release work order").click();
  await expect(f.dialog).toBeVisible();
  const after = await f.inventory();
  expect(after.workOrders).toHaveLength(1);
  expect(after.workOrders[0].stockId).toBe(stock.itemId);
  expect(after.items[0].inProduction).toBe(5);
  await page.goto(planning);
  await expect(
    page.getByText("No shortages for this selection."),
  ).toBeVisible();
  await page.goto(url);
  await expect(input).toHaveValue("5");
  await button(f.view, "Release work order").click();
  await expect(f.view).toContainText("This shortage changed");
  expect((await f.inventory()).workOrders).toHaveLength(1);
  expect(f.errors).toEqual([]);
});

test("a held outside operation drafts once on approval and opens under Orders", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  const { base, read, write, inventory, itemId, occurrenceId } = f;
  const path = base + "/items/" + itemId;
  const { releaseId } = await issue(f, "First run");
  const { partId } = await read(path + "/changes");
  await write("/api/inventory", (await inventory()).revision, {
    action: "releaseWorkOrder",
    partId,
    occurrenceId,
    quantity: 3,
    allowReviewHolds: true,
    expectedReleaseId: releaseId,
    projectRevision: (await read(base + "/state")).project.revision,
  });
  expect((await inventory()).orders).toHaveLength(0);
  await review(f, releaseId, 1, "approved");
  expect((await inventory()).orders).toHaveLength(0);
  await review(f, releaseId, 0, "approved");
  const state = await inventory();
  expect(state.orders).toHaveLength(1);
  const [order] = state.orders;
  expect(order).toMatchObject({
    status: "draft",
    vendor: "Foothill Metals",
    buyer: "Ryan",
    routeOrder: true,
  });
  expect(order.lines[0]).toMatchObject({
    releaseId,
    workOrderId: state.workOrders[0].id,
    unitCents: 1200,
    quantity: 3,
    received: 0,
  });
  await page.goto("/inventory.html?order=" + order.id + "#orders");
  await expect(page.locator(".purchase-table")).toContainText("WO-1001");
  await expect(button(page, "Receive items")).toHaveCount(0);
  expect(f.errors).toEqual([]);
});

test("an automatic outside operation stays in My Work until reserved material is issued", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  const { releaseId } = await issue(f, "Production run");
  await review(f, releaseId, 0, "approved");
  await review(f, releaseId, 1, "approved");
  const { partId } = await f.read(f.base + "/items/" + f.itemId + "/changes");
  const { people } = await f.read("/api/team");
  const owner = people.find((p) => p.name === "Wyatt").id;
  const post = async (action, body) =>
    f.write("/api/inventory", (await f.inventory()).revision, {
      action,
      ...body,
    });
  const { itemId: stockId } = await post("saveItem", {
    item: {
      name: "Bearing mount",
      partId,
      projectId: f.project,
      itemId: f.itemId,
      unit: "pcs",
      initialQuantity: 2,
      minStock: 1,
      reorderQty: 3,
    },
  });
  const { itemId: materialStockId } = await post("saveItem", {
    item: {
      name: "Castings",
      unit: "pcs",
      initialQuantity: 3,
      location: "Bin-1",
    },
  });
  await post("setReorderMaterial", {
    stockId,
    materialStockId,
    perPiece: 1,
    personId: owner,
  });
  await post("recordCustomerOrder", {
    stockId,
    quantity: 1,
    source: "customer",
    reference: "External-1",
    name: "Customer",
  });
  const state = await f.inventory();
  expect(state.orders).toHaveLength(0);
  const [job] = state.workOrders;
  expect(job.autoRelease).toBe(true);
  const task = (await f.read("/api/tasks")).tasks.find(
    (t) => t.workOrderId === job.id && t.action === "issue",
  );
  expect(task.assigneeId).toBe(owner);
  await f.write("/api/tasks", state.revision, {
    action: "advanceWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
    transition: "issue",
  });
  const next = await f.inventory();
  expect(next.orders).toHaveLength(1);
  expect(next.orders[0]).toMatchObject({
    buyerId: owner,
    status: "draft",
    vendor: "Foothill Metals",
  });
  expect(next.orders[0].lines[0]).toMatchObject({
    quantity: 3,
    workOrderId: job.id,
  });
  expect(next.items.find((item) => item.id === materialStockId).onHand).toBe(0);
  expect(next.items.find((item) => item.id === stockId).onHand).toBe(2);
  expect(f.errors).toEqual([]);
});

test("a one-off OSV name on an issued order can be saved, changed and ordered manually", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, request, context, baseURL }, true);
  // A directory vendor would automatically create a draft PO and lock editing.
  f.operations[0].vendor = "Local grinding";
  delete f.operations[0].vendorId;
  await f.savePlan();
  await f.show();
  await f.release("WO-1001", 2);
  const directory = await f.read("/api/team");
  const vendor = f.dialog.getByLabel("Vendor name", { exact: true });
  await vendor.fill("Temp grinding");
  await button(f.dialog, "Save changes").click();
  await expect(f.chain.first()).toContainText("Temp grinding");
  await f.close();
  await f.open("WO-1001");
  await expect(vendor).toHaveValue("Temp grinding");
  expect((await f.inventory()).orders).toHaveLength(0);
  await button(f.dialog, "Mark ordered").click();
  await expect(button(f.dialog, "Mark received")).toBeVisible();
  await f.close();
  await f.release("WO-1002", 1);
  await vendor.fill("Footh");
  await f.dialog
    .getByRole("option", { name: "Foothill Metals", exact: true })
    .click();
  await button(f.dialog, "Save changes").click();
  await expect(f.chain.first()).toContainText("Foothill Metals");
  const operations = (await f.inventory()).workOrders.map(
    (job) => job.operations[0],
  );
  expect(
    operations.find((op) => op.vendor === "Temp grinding").vendorId,
  ).toBeUndefined();
  expect(
    operations.find((op) => op.vendor === "Foothill Metals").vendorId,
  ).toBe(directory.vendors.find((v) => v.name === "Foothill Metals").id);
  expect((await f.read("/api/team")).revision).toBe(directory.revision);
});

test("Starting blank and retrying an unconfirmed instruction save posts stock once", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "Create work order").click();
  await expect(
    f.view.getByRole("radio", { name: "From part instructions" }),
  ).toBeChecked();
  await f.view.getByRole("radio", { name: "Start blank" }).check();
  await f.view.getByLabel("First operation", { exact: true }).fill("Turn");
  await f.view.getByLabel("Order quantity", { exact: true }).fill("3");
  await button(f.view, "Release work order").click();
  await expect(f.dialog.locator(".wo-facts")).toContainText("Turn");
  await button(f.dialog, "Save to manufacturing instructions").click();
  const review = f.dialog.getByRole("group", {
    name: "Review manufacturing instructions",
  });
  await expect(review).toContainText("Future sequence · Turn → Mill → Inspect");
  await button(review, "Cancel").click();
  const getPlan = async () =>
    (await f.read(f.base + "/state")).items
      .find((row) => row.id === f.itemId)
      .fields.manufacturing.operations.map((op) => op.title);
  expect(await getPlan()).toEqual(["Mill", "Inspect"]);
  const attempts = [];
  await page.route("**/items/" + f.itemId + "/manufacturing", async (route) => {
    attempts.push(route.request().postDataJSON().operationId);
    if (attempts.length === 1) {
      // The server saved the setup, but the browser never got the receipt.
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await f.finish.click();
  await button(review, "Complete and update part instructions").click();
  await expect(f.dialog).toContainText("Order completed.");
  await button(f.dialog, "Retry instruction save").click();
  await expect(f.dialog).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toBe(attempts[1]);
  expect(await getPlan()).toEqual(["Turn", "Mill", "Inspect"]);
  const inventory = await f.inventory();
  expect(inventory.workOrders).toHaveLength(1);
  expect(inventory.movements).toHaveLength(1);
  expect(inventory.items[0].onHand).toBe(3);
  expect(f.errors).toEqual([]);
});

test("Plan, review and release a build to stock with a soft target", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  await button(f.view, "Create work order from part").click();
  await f.view.getByLabel("Order quantity", { exact: true }).fill("3");
  await f.view
    .getByLabel("Build priority", { exact: true })
    .selectOption("filler");
  await f.view.getByLabel("Target date", { exact: true }).fill("2027-05-18");
  await button(f.view, "Plan work order").click();
  await expect(page).toHaveURL(/shop=plan#manufacturing$/);
  const plan = page.locator(".shop-panel").filter({ hasText: "PLAN-1001" });
  await expect(plan).toContainText("Target 2027-05-18");
  await expect(plan).toContainText("Filler");
  expect((await f.inventory()).workOrders).toHaveLength(0);
  await button(plan, "What’s holding this up?").click();
  await expect(plan.locator(".quote-summary")).toContainText(
    "Filler capacity unconfirmed",
  );
  await button(plan, "What’s holding this up?").click();
  await plan.locator(".job-schedule summary").click();
  await plan.getByLabel("Build priority", { exact: true }).selectOption("p2");
  await button(plan, "Save schedule").click();
  await expect(plan.locator(".job-schedule summary")).toContainText(
    "Priority 2",
  );
  await button(plan, "Release planned order").click();
  await expect(plan).toHaveCount(0);
  const released = await f.inventory();
  expect(released.workOrders).toHaveLength(1);
  expect(released.workOrders[0]).toMatchObject({
    quantity: 3,
    priority: "p2",
    buildReason: "stock",
    targetDate: "2027-05-18",
  });
  await f.show();
  await f.open("WO-1001");
  await f.dialog.locator(".job-schedule summary").click();
  await f.dialog
    .getByLabel("Build priority", { exact: true })
    .selectOption("p1");
  await button(f.dialog, "Save schedule").click();
  await expect(f.dialog.locator(".job-schedule summary")).toContainText(
    "Priority 1",
  );
  expect(f.errors).toEqual([]);
});

test("a buyer can expedite one operation before placing its draft purchase order", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL }, true);
  f.operations[0].timing = { standard: 12, p1: 4, p1Fee: 35 };
  await f.savePlan();
  await f.show();
  await f.release("WO-1001", 5);
  const { dialog } = f;
  await button(dialog, "Time & cost").click();
  await expect(dialog).toContainText("12 workdays");
  const priority = dialog.getByLabel("Operation priority", { exact: true });
  await priority.selectOption("p1");
  await expect(dialog).toContainText("4 workdays · $35.00 expedite fee");
  await button(dialog, "Save changes").click();
  await expect
    .poll(
      async () => (await f.inventory()).workOrders[0].operations[0].priority,
    )
    .toBe("p1");
  const state = await f.inventory();
  expect(state.orders[0].status).toBe("draft");
  expect(state.orders[0].lines[0].unitCents).toBe(1200);
  expect(state.workOrders[0].operations[1].priority).toBeUndefined();
  expect(f.errors).toEqual([]);
});

test("Customer builds link to a promised date and reflect subsequent order edits", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  await f.release("WO-1001", 2);
  const state = await f.inventory();
  const stockId = state.workOrders[0].stockId;
  await f.write("/api/inventory", state.revision, {
    action: "recordCustomerOrder",
    source: "customer",
    stockId,
    name: "Customer",
    reference: "SO-20",
    quantity: 5,
    dueDate: "2027-03-09",
  });
  await f.show();
  await button(f.view, "Create work order from part").click();
  await f.view.getByLabel("Order quantity", { exact: true }).fill("3");
  await f.view
    .getByLabel("Build reason", { exact: true })
    .selectOption("customer");
  await expect(f.view.locator(".job-schedule-note")).toContainText(
    "Due 2027-03-09",
  );
  await button(f.view, "Release work order").click();
  await expect(f.dialog.locator(".job-schedule summary")).toContainText(
    "Customer order · SO-20",
  );
  await expect(f.dialog.locator(".job-schedule summary")).toContainText(
    "Due 2027-03-09",
  );
  const updated = await f.inventory();
  const sale = updated.customerOrders[0];
  const linked = updated.workOrders[1];
  expect(linked.customerOrderId).toBe(sale.id);
  await f.write("/api/inventory", updated.revision, {
    action: "editCustomerOrder",
    customerOrderId: sale.id,
    dueDate: "2027-03-14",
  });
  await page.reload();
  await expect(f.dialog.locator(".job-schedule summary")).toContainText(
    "Due 2027-03-14",
  );
  expect(f.errors).toEqual([]);
});

test("A tooling build requires both dates and excludes accepted pieces from sellable stock", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  await page.setViewportSize({ width: 380, height: 760 });
  await button(f.view, "Create work order from part").click();
  await f.view.getByLabel("Order quantity", { exact: true }).fill("2");
  await f.view
    .getByLabel("Build reason", { exact: true })
    .selectOption("internal");
  await f.view.getByLabel("Purpose", { exact: true }).selectOption("tooling");
  const due = f.view.getByLabel("Due date", { exact: true }),
    target = f.view.getByLabel("Target date", { exact: true });
  await expect(target).toHaveJSProperty("required", true);
  await expect(due).toHaveJSProperty("required", true);
  await due.fill("2027-03-12");
  await target.fill("2027-03-19");
  await expect(target).toHaveAttribute("max", "2027-03-12");
  await target.fill("2027-03-10");
  await button(f.view, "Release work order").click();
  const summary = f.dialog.locator(".job-schedule");
  await expect(summary).toContainText("Internal use · Tooling");
  await expect(summary).toContainText("Target 2027-03-10 · Due 2027-03-12");
  const state = await f.inventory();
  expect(state.workOrders[0].stockId).toBe("");
  expect(state.items.every((item) => !item.inProduction)).toBe(true);
  expect(f.errors).toEqual([]);
});

test("an active step prevents renaming, moving adjacent steps and reopening prior work", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ page, context, request, baseURL });
  await f.release("WO-1001", 2);
  const { dialog, chain, finish } = f;
  const markStarted = async (index) => {
    await dialog
      .getByLabel("Status", { exact: true })
      .selectOption("In progress");
    await expect
      .poll(
        async () =>
          (await f.inventory()).workOrders[0].operations[index].workStatus,
      )
      .toBe("In progress");
  };
  await markStarted(0);
  await button(dialog, "Instructions").click();
  await expect(dialog).toContainText(
    "the operation name and position are locked.",
  );
  await expect(
    dialog.getByLabel("Operation name", { exact: true }),
  ).toHaveCount(0);
  await expect(button(dialog, "Move down")).toHaveCount(0);
  await chain.last().click();
  await button(dialog, "Instructions").click();
  await expect(
    dialog.getByLabel("Operation name", { exact: true }),
  ).toHaveValue("Inspect");
  await expect(button(dialog, "Move up")).toHaveCount(0);
  await chain.first().click();
  await finish.click();
  await expect(chain.last()).toHaveAttribute("aria-expanded", "true");
  await markStarted(1);
  const reopen = dialog
    .locator(".mfg-chain-row .mfg-state input[type=checkbox]")
    .first();
  await expect(reopen).toBeChecked();
  await expect(reopen).toBeDisabled();
  await expect(reopen).toHaveAttribute(
    "aria-description",
    "Later work has already started.",
  );
});
