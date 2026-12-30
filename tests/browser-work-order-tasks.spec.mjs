import { test, expect } from "@playwright/test";

test("work released from Parts opens the exact order with no project, including after archival", async ({
  browser,
  request,
  context,
  page,
  baseURL,
}) => {
  // Four deep links and a second browser session share this fixture.
  test.setTimeout(60000);
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path) => (await api.get(path)).json();
  const write = async (path, data, method = "POST") => {
    const r = await api.fetch(path, {
      method,
      data: { ...data, operationId: crypto.randomUUID() },
      headers: { origin: baseURL },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const engine = "/api/project-engine";
  const project = engine + "/projects/" + crypto.randomUUID();
  const created = await write(project, {
    name: "Test build",
    expectedRevision: null,
  });
  const create = (path, name, expectedRevision) =>
    write(path, {
      details: { name, fields: { supply: "made" } },
      expectedRevision,
    });
  const local = await create(project + "/items", "Fixture", created.revision);
  const free = await create(engine + "/library", "Free part", null);
  const parent = engine + "/projects/" + crypto.randomUUID();
  const design = await write(parent, {
    name: "Original",
    expectedRevision: null,
  });
  const shared = await create(parent + "/items", "Shared pin", design.revision);
  const other = engine + "/projects/" + crypto.randomUUID();
  const target = await write(other, {
    name: "Other build",
    expectedRevision: null,
  });
  await write(other + "/library-items", {
    expectedRevision: target.revision,
    sourceProjectId: design.projectId,
    sourceItemId: shared.itemId,
    sourceOccurrenceId: shared.occurrenceId,
  });
  const { items } = await read(engine + "/library");
  const orders = [];
  for (const { itemId, occurrenceId } of [local, free, shared]) {
    const { projectId, partId } = items.find((row) => row.itemId === itemId);
    const base = engine + "/projects/" + projectId;
    const { revision } = await write(
      base + "/items/" + itemId + "/manufacturing",
      {
        expectedRevision: (await read(base + "/state")).project.revision,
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
          rate: null,
          quantity: null,
        },
      },
      "PATCH",
    );
    await write("/api/inventory", {
      action: "releaseWorkOrder",
      partId,
      occurrenceId,
      quantity: 4,
      projectRevision: revision,
      expectedRevision: (await read("/api/inventory")).revision,
    });
    if (base === project)
      await write(project + "/archive", {
        archived: true,
        expectedRevision: revision,
      });
    if (base === parent)
      await write(parent + "/occurrences/" + occurrenceId + "/archive", {
        expectedRevision: revision,
      });
    orders.push({ partId, order: "WO-" + (1001 + orders.length) });
  }
  const tasks = (await read("/api/tasks")).tasks;
  expect(tasks).toHaveLength(3);
  for (const { partId, order } of orders) {
    const task = tasks.find((row) => row.partId === partId);
    expect(task).toMatchObject({
      fromParts: true,
      projectName: "Parts",
      projectNumber: "",
      workOrderNumber: order,
    });
    await page.goto("/tasks.html?partId=" + partId);
    const row = page.locator("li.tasks-row");
    await expect(row).toHaveCount(1);
    const link = row.getByRole("link", { name: order, exact: true });
    await expect(link).toBeVisible();
    await expect(row.locator(".tasks-body")).toBeHidden();
    await link.click();
    await expect(page.locator(".wo-dialog-host .mfg-workbook")).toContainText(
      order,
    );
    await expect(page).toHaveURL(
      "/inventory.html?job=" +
        task.workOrderId +
        "&run=1&operation=" +
        task.opId +
        "#manufacturing",
    );
    await expect(page.locator(".project-part-identity")).toHaveCount(0);
  }
  // An invited reader must be able to follow a shared work-order link
  // without acquiring the right to modify the production record.
  const team = await read("/api/team");
  const { inviteUrl } = await write("/api/team", {
    action: "invite",
    id: team.people.find((member) => member.id !== team.ownerPersonId).id,
    expectedRevision: team.revision,
    email: "reader@dept.test",
  });
  const reader = await browser.newContext({ baseURL });
  try {
    const viewer = await reader.newPage();
    await viewer.goto(inviteUrl);
    await viewer
      .getByLabel("Password", { exact: true })
      .fill("temporary-reader-password");
    await viewer
      .getByLabel("Confirm password")
      .fill("temporary-reader-password");
    await viewer.getByRole("button", { name: "Activate account" }).click();
    // The session cookie is set before activation reloads My Work. Wait
    // for the signed-in screen so that reload cannot interrupt the deep link.
    await expect(viewer.locator("#buckets")).toBeVisible();
    expect((await reader.request.get("/api/inventory")).status()).toBe(200);
    await viewer.goto(page.url());
    const book = viewer.locator(".wo-dialog-host .mfg-workbook");
    await expect(book).toContainText("WO-1003");
    await expect(
      book.getByRole("button", { name: "Cancel work order" }),
    ).toHaveCount(0);
    await expect(
      book.getByRole("button", { name: "Complete operation" }),
    ).toHaveCount(0);
  } finally {
    await reader.close();
  }
});
test("simultaneous work orders can be completed from My tasks", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const write = async (path, data, method = "POST") => {
    const r = await api.fetch(path, {
      method,
      data: { ...data, operationId: crypto.randomUUID() },
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const projectId = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + projectId;
  const pro = await write(base, { name: "Factory", expectedRevision: null });
  const item = await write(base + "/items", {
    expectedRevision: pro.revision,
    details: { name: "Test bracket", fields: { supply: "made" } },
  });
  const { itemId, occurrenceId } = item;
  const plan = {
    workOrders: true,
    operations: ["Mill", "Inspect"].map((title) => ({
      id: crypto.randomUUID(),
      title,
      assignee: "Ryan",
      source: "in-house",
      details: [
        {
          id: crypto.randomUUID(),
          kind: "procedure",
          value: "Set zero on face A.",
        },
      ],
    })),
    builds: [],
    rate: null,
    quantity: null,
  };
  const setup = await write(
    base + "/items/" + itemId + "/manufacturing",
    { occurrenceId, plan, expectedRevision: item.revision },
    "PATCH",
  );
  const inventory = async () => (await api.get("/api/inventory")).json();
  const tasks = async () => (await api.get("/api/tasks")).json();
  expect((await tasks()).tasks).toHaveLength(0);
  for (let quantity of [6, 11])
    await write("/api/inventory", {
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      quantity,
      trackStock: quantity !== 6,
      projectRevision: setup.revision,
      expectedRevision: (await inventory()).revision,
    });
  await page.goto("/tasks.html");
  const rows = page.locator("li.tasks-row");
  await expect(rows).toHaveCount(2);
  await expect(
    rows.first().getByRole("link", { name: "WO-1001" }),
  ).toBeVisible();
  await expect(page.locator(".tasks-labels span")).toHaveText([
    "Part",
    "Operation",
    "Qty",
    "Status",
    "Work order",
  ]);
  const cells = rows.first().locator(".tasks-summary > *, .tasks-work-order");
  const headers = page.locator(".tasks-labels > span");
  for (let index = 0; index < 5; index++) {
    const a = await cells.nth(index).boundingBox(),
      b = await headers.nth(index).boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  }
  const second = (await inventory()).workOrders.find(
    (o) => o.number === "WO-1002",
  );
  await expect(
    rows.last().getByRole("link", { name: "WO-1002" }),
  ).toHaveAttribute(
    "href",
    "/inventory.html?job=" +
      second.id +
      "&run=1&operation=" +
      second.operations[0].id +
      "#manufacturing",
  );
  const job = (await inventory()).workOrders.find(
    (o) => o.number === "WO-1001",
  );
  await page.goto(
    "/tasks.html?workOrder=" + job.id + "&operation=" + job.operations[0].id,
  );
  await expect(rows.first().locator(".tasks-summary")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(rows.last().locator(".tasks-body")).toBeHidden();
  await rows.first().getByText("Open manufacturing setup").click();
  const instructions = rows.first().locator(".setup-instructions");
  await expect(instructions).toContainText("Set zero on face A.");
  await instructions
    .getByRole("button", { name: "Detailed", exact: true })
    .click();
  await expect(instructions).toContainText("Set zero on face A.");
  await expect(
    instructions.getByRole("button", { name: "Edit step" }),
  ).toHaveCount(0);
  await instructions
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  await instructions.getByRole("checkbox").first().check();
  await expect(instructions).toContainText("1 / 1 complete");
  await expect(
    (await inventory()).workOrders.find((o) => o.id === job.id),
  ).toEqual(job);
  await expect(
    rows.first().locator(".tasks-part").getByRole("link"),
  ).toHaveAttribute(
    "href",
    "/inventory.html?job=" +
      job.id +
      "&run=1&operation=" +
      job.operations[0].id +
      "#manufacturing",
  );
  await page.locator("#task-filter").click();
  await page.getByLabel("Search tasks").fill("wo-1002");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("11 pcs");
  await rows.first().locator(".tasks-summary").click();
  const finish = rows.first().getByRole("button", { name: "Complete" });
  await finish.click();
  await expect(rows.first()).toContainText("Inspect");
  await rows.first().locator(".tasks-summary").click();
  await finish.click();
  const box = page.getByRole("dialog");
  await expect(box.getByLabel("Good quantity")).toHaveValue("11");
  await expect(box).toContainText("adds the good quantity to stock");
  await box.getByLabel("Good quantity").fill("8");
  await box.getByRole("button", { name: "Complete" }).click();
  await expect(box).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  await page.getByLabel("Search tasks").clear();
  await expect(rows).toHaveCount(1);
  await expect(
    rows.first().getByRole("link", { name: "WO-1001" }),
  ).toBeVisible();
  expect((await inventory()).items[0].onHand).toBe(8);
  await finish.click();
  await expect(rows.first()).toContainText("Inspect");
  await rows.first().locator(".tasks-summary").click();
  await finish.click();
  await expect(box).toContainText("without updating stock");
  await box.getByRole("button", { name: "Complete" }).click();
  await expect(box).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  const result = await inventory();
  expect(result.items[0].onHand).toBe(8);
  expect(
    result.workOrders.find((order) => order.number === "WO-1001").good,
  ).toBe(6);
});
