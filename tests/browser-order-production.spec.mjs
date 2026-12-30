import { test, expect } from "@playwright/test";

async function fixture({ request, context, baseURL }, blanks = 4) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const call = async (path, data, method = data ? "POST" : "GET") => {
    const response = await context.request.fetch(path, {
      method,
      ...(data && {
        headers: { origin: baseURL },
        data: { operationId: crypto.randomUUID(), ...data },
      }),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { people } = await call("/api/team");
  const person = (who) => people.find((p) => p.name === who).id;
  const owner = person("Wyatt");
  const { projectId, itemId, occurrenceId, revision } = await call(
    "/api/project-engine/library",
    {
      details: { name: "Bearing mount", fields: { supply: "made" } },
      expectedRevision: null,
    },
  );
  const project = "/api/project-engine/projects/" + projectId,
    part = project + "/items/" + itemId;
  const current = async () => (await call(project + "/state")).project.revision;
  const operations = ["Mill", "Inspect"].map((title, i) => ({
    title,
    id: crypto.randomUUID(),
    source: "in-house",
    details: [
      {
        id: crypto.randomUUID(),
        kind: "procedure",
        value: "Check the first piece.",
      },
    ],
    assignee: i ? "Wes" : "Ryan",
    assigneeId: person(i ? "Wes" : "Ryan"),
  }));
  await call(
    part + "/manufacturing",
    {
      expectedRevision: revision,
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
  const { partId } = await call(part + "/changes");
  const release = async () => {
    const { releaseId } = await call(part + "/releases", {
      expectedRevision: await current(),
      occurrenceId,
      fileIds: [],
      whatChanged: "First revision",
      whyChanged: "Production run",
    });
    return async (i) =>
      call(part + "/approvals", {
        expectedRevision: await current(),
        releaseId,
        opId: operations[i].id,
        status: "unchanged",
        participantId: person("Ryan"),
      });
  };
  const read = () => call("/api/inventory");
  const post = async (action, data) =>
    call("/api/inventory", {
      expectedRevision: (await read()).revision,
      action,
      ...data,
    });
  const { itemId: stockId } = await post("saveItem", {
    item: {
      sku: "PT-23",
      projectId,
      itemId,
      partId,
      name: "Bearing mount",
      unit: "pcs",
      initialQuantity: 10,
      minStock: 4,
      reorderQty: 4,
      made: true,
    },
  });
  const { itemId: materialStockId } = await post("saveItem", {
    item: {
      sku: "BL-30",
      name: "Blanks",
      unit: "pcs",
      initialQuantity: blanks,
      location: "A-02",
    },
  });
  const setup = () =>
    post("setReorderMaterial", {
      stockId,
      personId: owner,
      materialStockId,
      perPiece: 1,
    });
  const record = async (quantity = 6) => {
    const body = {
      action: "recordCustomerOrder",
      expectedRevision: (await read()).revision,
      operationId: crypto.randomUUID(),
      source: "customer",
      name: "Sample customer",
      reference: "A001",
      stockId,
      quantity,
    };
    const result = await call("/api/inventory", body);
    await call("/api/inventory", body);
    return result;
  };
  return {
    post,
    call,
    read,
    setup,
    release,
    record,
    owner,
    stockId,
    materialStockId,
    partId,
  };
}

test("approval releases pending demand to the manufacturing owner and issue and completion only post once", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const {
    setup,
    call,
    read,
    record,
    release,
    owner,
    stockId,
    materialStockId,
  } = await fixture({ request, context, baseURL });
  await record();
  let ledger = await read();
  const finished = () => ledger.items.find((i) => i.id === stockId);
  const raw = () => ledger.items.find((i) => i.id === materialStockId);
  expect(finished()).toMatchObject({ onHand: 10, available: 4, projected: 4 });
  expect(ledger.workOrders).toHaveLength(0);
  expect(ledger.replenishment[0].reason).toMatch(/owner/i);
  await setup();
  expect((await read()).workOrders).toHaveLength(0);
  const approve = await release();
  await approve(0);
  expect((await read()).workOrders).toHaveLength(0);
  await approve(1);
  ledger = await read();
  expect(ledger.workOrders, JSON.stringify(ledger.replenishment)).toHaveLength(
    1,
  );
  const [job] = ledger.workOrders;
  expect(job).toMatchObject({
    autoRelease: true,
    quantity: 4,
    manufacturingOwnerId: owner,
  });
  expect(job.operations[0].assigneeId).toBe(owner);
  expect(job.operations[1].assignee).toBe("Wes");
  expect(finished()).toMatchObject({ onHand: 10, available: 4, projected: 8 });
  expect(raw()).toMatchObject({ onHand: 4, available: 0 });
  await page.goto("/tasks.html?workOrderId=" + job.id + "&person=" + owner);
  await expect(page.getByText("Mill", { exact: true }).first()).toBeVisible();
  const move = async (i, transition, good) => {
    const data = {
      expectedRevision: ledger.revision,
      workOrderId: job.id,
      opId: job.operations[i].id,
      action: "advanceWorkOrder",
      operationId: crypto.randomUUID(),
      transition,
      good,
    };
    await call("/api/tasks", data);
    await call("/api/tasks", data);
    ledger = await read();
  };
  await move(0, "issue");
  expect(raw().onHand).toBe(0);
  await move(0, "complete");
  expect(finished().onHand).toBe(10);
  await move(1, "complete", 4);
  expect(finished()).toMatchObject({ onHand: 14, available: 8, projected: 8 });
  expect(ledger.workOrders).toHaveLength(1);
});

test("insufficient material blocks release until restocked and the open lot covers the reorder point", async ({
  request,
  context,
  baseURL,
}) => {
  const { post, setup, read, release, record, materialStockId, stockId } =
    await fixture({ request, context, baseURL }, 3);
  await setup();
  const approve = await release();
  await approve(0);
  await approve(1);
  await record();
  const held = await read();
  expect(held.workOrders).toHaveLength(0);
  expect(held.replenishment[0].reason).toContain("Blanks");
  await post("adjust", {
    itemId: materialStockId,
    delta: 1,
    location: "A-02",
    reason: "Receipt",
  });
  await post("recheckReplenishment", { stockId });
  expect((await read()).workOrders).toHaveLength(1);
});

test("My Work lets the manufacturing owner issue the reserved material, then hands inspection to its assigned worker", async ({
  request,
  context,
  browser,
  baseURL,
}) => {
  const {
    setup,
    call,
    read,
    record,
    release,
    owner,
    stockId,
    materialStockId,
  } = await fixture({ request, context, baseURL });
  await setup();
  const approve = await release();
  await approve(0);
  await approve(1);
  await record();
  const [job] = (await read()).workOrders;
  const stock = async (id) => (await read()).items.find((row) => row.id === id);
  const activate = async (id, email) => {
    // Both steps belong to the same machining job. The handoff changes
    // the assigned person while both operators retain shop access.
    const grant = await call("/api/team", {
      action: "departments",
      id,
      departments: ["Machining"],
      expectedRevision: (await call("/api/team")).revision,
    });
    const { inviteUrl } = await call("/api/team", {
      action: "invite",
      id,
      email,
      expectedRevision: grant.revision,
    });
    const member = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    const page = await member.newPage();
    await page.goto(inviteUrl);
    await page
      .getByLabel("Password", { exact: true })
      .fill("temporary-production-test");
    await page.getByLabel("Confirm password").fill("temporary-production-test");
    await page.getByRole("button", { name: "Activate account" }).click();
    await expect(page.locator("#buckets")).toBeVisible();
    return page;
  };
  const operator = await activate(owner, "wyatt@example.test");
  const reviewer = await activate(
    job.operations[1].assigneeId,
    "wes@example.test",
  );
  try {
    const mill = operator.locator("li.tasks-row");
    const inspect = reviewer.locator("li.tasks-row");
    await expect(mill).toHaveCount(1);
    await expect(mill.locator(".tasks-summary")).toContainText("Mill");
    const order = mill.getByRole("button", { name: job.number, exact: true });
    await expect(order).toBeVisible();
    await expect(mill.getByRole("link")).toHaveCount(0);
    expect(
      await operator.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await expect(inspect).toHaveCount(0);
    const restricted = await (await operator.request.get("/api/tasks")).json();
    expect(restricted.tasks[0].materials[0]).toMatchObject({
      location: "A-02",
      required: 4,
      reserved: 4,
      consumed: 0,
    });
    expect(JSON.stringify(restricted)).not.toContain(materialStockId);
    await order.click();
    await expect(order).toHaveAttribute("aria-expanded", "true");
    await expect(mill.locator(".tasks-body")).toBeVisible();
    await expect(mill).toContainText("Step 1 of 2");
    await expect(mill).toContainText("Blanks");
    await expect(mill).toContainText("A-02");
    const button = (root, name) =>
      root.getByRole("button", { name, exact: true });
    await expect(button(mill, "Complete")).toHaveCount(0);
    await button(mill, "Record material use").click();
    await expect(button(mill, "Complete")).toBeEnabled();
    expect((await stock(materialStockId)).onHand).toBe(0);
    await button(mill, "Complete").click();
    await expect(mill).toHaveCount(0);
    expect((await stock(stockId)).onHand).toBe(10);
    await button(reviewer, "Refresh").click();
    await expect(inspect.locator(".tasks-summary")).toContainText("Inspect");
    await inspect.locator(".tasks-summary").click();
    await expect(button(inspect, "Record material use")).toHaveCount(0);
    await button(inspect, "Complete").click();
    const confirmation = reviewer.getByRole("dialog");
    await expect(confirmation.getByLabel("Good quantity")).toHaveValue("4");
    await button(confirmation, "Complete").click();
    await expect(inspect).toHaveCount(0);
    expect(await stock(stockId)).toMatchObject({ onHand: 14, available: 8 });
    expect((await stock(materialStockId)).onHand).toBe(0);
  } finally {
    await operator.context().close();
    await reviewer.context().close();
  }
});

test("two production lots reserve separate bins and leave only the remaining shortage pending", async ({
  request,
  context,
  baseURL,
}) => {
  const { post, read, release, record, setup, materialStockId, stockId } =
    await fixture({ request, context, baseURL }, 8);
  await post("transferStock", {
    itemId: materialStockId,
    fromLocation: "A-02",
    toLocation: "B-01",
    quantity: 4,
  });
  const approve = await release();
  await approve(0);
  await approve(1);
  await setup();
  await record(14);
  const state = await read();
  expect(state.workOrders).toHaveLength(2);
  expect(state.workOrders.map((j) => j.materials[0].location).sort()).toEqual([
    "A-02",
    "B-01",
  ]);
  expect(
    new Set(state.workOrders.flatMap((j) => j.operations.map((op) => op.id)))
      .size,
  ).toBe(4);
  expect(state.replenishment[0]).toMatchObject({ stockId, quantity: 4 });
  expect(state.items.find((i) => i.id === materialStockId)).toMatchObject({
    onHand: 8,
    available: 0,
  });
  await post("cancelCustomerOrder", {
    customerOrderId: state.customerOrders[0].id,
  });
  const cancelled = await read();
  expect(cancelled.replenishment).toEqual([]);
  expect(cancelled.workOrders).toHaveLength(2);
});

test("Pending material checks stay with the administrator until a job can be released", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { setup, release, record, stockId, owner } = await fixture(
    { request, context, baseURL },
    3,
  );
  await setup();
  const approve = await release();
  await approve(0);
  await approve(1);
  await record();
  await page.goto("/tasks.html?view=admin");
  const row = page.locator("li.tasks-row");
  await expect(row).toContainText("Blanks");
  await expect(
    row.getByRole("link", { name: "Release checks" }),
  ).toHaveAttribute(
    "href",
    "/inventory.html?make=" + stockId + "#manufacturing",
  );
  await page.goto("/tasks.html?view=tasks&person=" + owner);
  await expect(page.locator("#results")).toContainText("No ready tasks");
  await expect(row).toHaveCount(0);
});

test("a customer shortage opens a live production tree and prefills a linked plan without booking more stock", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { call, read, stockId } = await fixture({ request, context, baseURL });
  const sale = await call("/api/inventory", {
    action: "recordCustomerOrder",
    expectedRevision: (await read()).revision,
    source: "customer",
    name: "Acme",
    reference: "WO-tree",
    stockId,
    quantity: 14,
    dueDate: "2030-09-10",
  });
  const url =
    "/inventory.html?customerOrder=" +
    sale.customerOrderId +
    "#customer-orders";
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto(url);
  const panel = page.locator(".sale-progress");
  await expect(panel).toContainText("10 reserved · 4 waiting");
  await expect(panel).toContainText("Bottleneck");
  const branch = panel.getByRole("button", { name: /Bearing mount/ });
  await expect(branch).toHaveAttribute("aria-expanded", "true");
  // Only one four-piece lot carries this customer's deadline. The other
  // two lots in the replenishment request restore the shelf balance.
  await expect(branch).toContainText("Make 4");
  await expect(panel).toContainText("Need by 2030-09-10");
  await expect(panel).toContainText("Op 1 · Mill");
  await branch.click();
  const link = panel.getByRole("link", { name: "Plan 4 pcs" });
  await expect(link).toBeHidden();
  await branch.click();
  await expect(link).toBeVisible();
  expect(
    await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await link.click();
  const form = page.locator(".wo-release");
  await expect(form.getByLabel("Build reason")).toHaveValue("customer");
  await expect(form.getByLabel("Customer order")).toHaveValue(
    sale.customerOrderId,
  );
  await expect(form.getByLabel("Target date")).toHaveValue("2030-09-10");
  await expect(form.getByLabel("Order quantity")).toHaveValue("4");
  await form.getByRole("button", { name: "Plan work order" }).click();
  await expect(page).toHaveURL(/shop=plan#manufacturing$/);
  await page.goto(url);
  await expect(panel).toContainText("PLAN-1001");
  await expect(panel.getByRole("link", { name: "Plan 4 pcs" })).toHaveCount(0);
  const ledger = await read();
  expect(ledger.plannedOrders[0]).toMatchObject({
    customerOrderId: sale.customerOrderId,
    quantity: 4,
    buildReason: "customer",
  });
  expect(ledger.items.find((i) => i.id === stockId).onHand).toBe(10);

  // Cancelling the sale must leave an explicit decision about the linked
  // plan. Its reservations can still be useful for a separate stock build.
  await page.getByRole("tab", { name: "Shipping", exact: true }).click();
  await page.getByRole("button", { name: "Cancel order", exact: true }).click();
  const review = page.getByRole("link", {
    name: "Cancel or repurpose PLAN-1001",
  });
  await expect(review).toBeVisible();
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(
    page.getByRole("button", { name: "Confirm cancellation" }),
  ).toHaveCount(0);
  await review.click();
  const plan = page
    .locator(".shop-panel")
    .filter({ hasText: "PLAN-1001" })
    .first();
  await expect(plan.getByRole("button", { name: "Cancel plan" })).toBeVisible();
  await plan.getByLabel("Build reason").selectOption("stock");
  await plan.getByRole("button", { name: "Save schedule" }).click();
  await expect(plan.locator(".job-schedule summary")).toContainText(
    "Build to stock",
  );
  expect((await read()).plannedOrders[0].customerOrderId).toBeFalsy();
  await page.goto(url);
  await expect(review).toHaveCount(0);
});
