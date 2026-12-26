import { seedBrowserBuild } from "./helpers/legacy-build.mjs";
import { test, expect } from "@playwright/test";

async function fixture({ request, context, baseURL }, workOrders) {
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
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { operationId: crypto.randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const read = async (path) => (await api.get(path)).json();
  const projectId = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + projectId;
  const project = await write(base, {
    name: "Controls",
    expectedRevision: null,
  });
  const item = await write(base + "/items", {
    expectedRevision: project.revision,
    details: { name: "Handle", fields: { supply: "made" } },
  });
  const { itemId, occurrenceId } = item;
  const operations = ["Mill", "Inspect"].map((title) => ({
    id: crypto.randomUUID(),
    title,
    assignee: "Ryan",
    source: "in-house",
    details: [],
  }));
  let setup = item;
  if (workOrders) {
    setup = await write(
      base + "/items/" + itemId + "/manufacturing",
      {
        expectedRevision: item.revision,
        occurrenceId,
        plan: { workOrders, operations, builds: [] },
      },
      "PATCH",
    );
  } else {
    await seedBrowserBuild(api, origin, projectId, itemId, operations);
  }
  const inventory = () => read("/api/inventory");
  const release = async () =>
    write("/api/inventory", {
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      quantity: 10,
      trackStock: false,
      projectRevision: setup.revision,
      expectedRevision: (await inventory()).revision,
    });
  return {
    setupUrl:
      "/project.html?" +
      new URLSearchParams({
        project: projectId,
        item: itemId,
        occurrence: occurrenceId,
        show: "manufacturing",
      }),
    orderUrl: (id) =>
      "/project.html?" +
      new URLSearchParams({
        project: projectId,
        item: itemId,
        occurrence: occurrenceId,
        workOrder: id,
      }),
    read,
    inventory,
    release,
    operations,
    state: () => read(base + "/state"),
  };
}

async function expectInspection(page, name) {
  const panel = page.getByRole("region", { name, exact: true });
  await expect(
    panel.getByRole("button", { name: /^Operation 2, Inspect/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    panel.getByRole("button", { name: "General", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
}

test("a responsibility opens the specified setup on the part and an obsolete operation cannot select another step", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL }, true);
  const before = await f.state();
  const { records } = await f.read("/api/project-engine/responsibilities");
  const inspect = records.find((r) => r.operationId === f.operations[1].id);
  await page.goto(inspect.href);
  await expectInspection(page, "Manufacturing setup");
  await expect(
    page.getByRole("navigation", { name: "Feature tree" }),
  ).toHaveCount(0);
  const stale = new URL(page.url());
  stale.searchParams.set("operation", crypto.randomUUID());
  await page.goto(stale.href);
  await expect(page.locator("[data-notice]")).toContainText(
    "no longer in the manufacturing setup",
  );
  await expect(page.locator('.mfg-reveal[aria-expanded="true"]')).toHaveCount(
    0,
  );
  expect((await f.state()).project.revision).toBe(before.project.revision);
});

for (const orders of [false, true]) {
  test(
    "Waiting task opens the requested operation without advancing " +
      (orders ? "either released work order" : "the single build"),
    async ({ page, request, context, baseURL }) => {
      const f = await fixture({ request, context, baseURL }, orders);
      if (orders) {
        await f.release();
        await f.release();
      }
      const before = await f.state();
      const { workOrders } = await f.inventory();
      await page.goto("/tasks.html");
      await page.getByRole("button", { name: "Waiting", exact: true }).click();
      const opId = orders
        ? workOrders.find((o) => o.number === "WO-1002").operations[1].id
        : f.operations[1].id;
      const row = page.locator('[data-task-id="' + opId + '"]');
      await row.locator(".tasks-summary").click();
      await row.locator(".tasks-part").getByRole("link").click();
      await expectInspection(
        page,
        orders ? "Work order WO-1002" : "Manufacturing setup",
      );
      if (orders) {
        const wrongOrder = new URL(page.url());
        expect(wrongOrder.pathname).toBe("/inventory.html");
        expect(wrongOrder.searchParams.get("operation")).toBe(opId);
        expect(wrongOrder.hash).toBe("#manufacturing");
        wrongOrder.searchParams.set("operation", crypto.randomUUID());
        await page.goto(wrongOrder.href);
        await expect(
          page.getByText("This operation is not part of this work order."),
        ).toBeVisible();
        await expect(
          page.locator('.mfg-reveal[aria-expanded="true"]'),
        ).toHaveCount(0);
        wrongOrder.searchParams.set("job", "invalid");
        await page.goto(wrongOrder.href);
        await expect(page.locator(".shop-page")).toBeVisible();
        await expect(page.locator(".wo-dialog-host")).toHaveCount(0);
        await page.goto(
          f.orderUrl("invalid") + "&operation=" + f.operations[1].id,
        );
        await expect(page.locator(".project-part-identity")).toBeVisible();
        await expect(
          page.locator('.mfg-reveal[aria-expanded="true"]'),
        ).toHaveCount(0);
      }
      expect((await f.inventory()).workOrders).toEqual(workOrders);
      expect((await f.state()).project.revision).toBe(before.project.revision);
    },
  );
}

test("Part notes follow the part and each work order keeps its own notes and progress", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL }, true);
  const first = await f.release();
  const second = await f.release();
  const view = page.locator('[data-section="manufacturing"]');
  const picker = view.getByRole("combobox", {
    name: "Work order",
    exact: true,
  });
  const job = view.locator(".wo-dialog-host");
  const details = job.locator('[aria-label="Work order details"]');
  const operations = job.locator('[aria-label="Operations"]');
  const part = view.getByLabel("Part notes", { exact: true });
  const order = details.getByLabel("Work order notes", { exact: true });
  const mill = operations.getByRole("checkbox", { name: "Mill complete" });
  const saved = async (id) =>
    (await f.inventory()).workOrders.find((row) => row.id === id);

  await page.goto(f.setupUrl);
  await part.fill("Use soft jaws for this part");
  await part.blur();
  await expect
    .poll(async () => (await f.state()).items[0].fields.manufacturing.partNotes)
    .toBe("Use soft jaws for this part");
  await view.getByRole("button", { name: "Open WO-1001", exact: true }).click();
  await expect(picker).toHaveValue(first.workOrderId);
  await expect(page).toHaveURL(/inventory\.html\?job=.*#manufacturing$/);
  await expect(
    view.getByRole("region", { name: "Manufacturing setup" }),
  ).toHaveCount(0);
  await expect(view.getByRole("dialog")).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(operations).toBeVisible();
  for (const label of ["Qty", "Status", "Revision", "Current operation"])
    await expect(details).toContainText(label);
  await expect(details).toContainText("Mill");
  await expect(mill).not.toBeChecked();
  await expect(mill).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(details).toContainText("Use soft jaws for this part");
  await expect(
    details.getByRole("textbox", { name: "Part notes", exact: true }),
  ).toHaveCount(0);
  await order.fill("Hold this batch for inspection");
  await order.blur();
  await expect
    .poll(async () => (await saved(first.workOrderId)).notes)
    .toBe("Hold this batch for inspection");
  await mill.click();
  await expect(mill).toBeChecked();
  await expect(details).toContainText("Inspect");
  await expect(
    details.getByRole("combobox", { name: "Status", exact: true }),
  ).toHaveValue("Assigned");

  await picker.selectOption({ label: "WO-1002" });
  await expect(picker).toHaveValue(second.workOrderId);
  await expect(details).toContainText("Mill");
  await expect(details).toContainText("Use soft jaws for this part");
  await expect(order).toHaveValue("");
  await expect(mill).not.toBeChecked();
  await order.fill("Ship these separately");
  await picker.selectOption({ label: "WO-1001" });
  await expect(picker).toHaveValue(first.workOrderId);
  await expect(order).toHaveValue("Hold this batch for inspection");
  await expect(mill).toBeChecked();
  await page.reload();
  await expect(details).toContainText("Use soft jaws for this part");
  await expect(order).toHaveValue("Hold this batch for inspection");
  await page.goto(f.orderUrl(second.workOrderId));
  await expect(picker).toHaveValue(second.workOrderId);
  await expect(page).toHaveURL(/inventory\.html\?job=.*#manufacturing$/);
  await expect(details).toContainText("Use soft jaws for this part");
  await expect(order).toHaveValue("Ship these separately");
  await expect(mill).not.toBeChecked();
});

test("Operation Notes follow the part and collapsed WO notes stay with one operation on one order", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL }, true);
  const first = await f.release();
  const second = await f.release();
  const view = page.locator('[data-section="manufacturing"]');
  const setup = view.getByRole("region", { name: "Manufacturing setup" });
  const job = view.locator(".wo-dialog-host");
  const operations = job.locator('[aria-label="Operations"]');
  const picker = job.getByRole("combobox", { name: "Work order", exact: true });
  const notes = (root, name = "Part operation notes") =>
    root.getByRole("textbox", { name, exact: true });
  const row = (root, title) =>
    root.getByRole("button", { name: title, exact: true });
  const mill = "Operation 1, Mill";
  const inspect = "Operation 2, Inspect";
  const millRow = operations.locator(".mfg-chain-row").first();
  const wo = notes(operations, "Work order operation notes");

  // A shared note added after release must reach both existing jobs.
  await page.goto(f.orderUrl(first.workOrderId));
  await row(job, "Close work order").click();
  await expect(page).toHaveURL(f.setupUrl);
  await row(setup, mill).click();
  const headings = (scope) => scope.locator(".mfg-operation-note label");
  await expect(headings(setup)).toHaveText([
    "Part operation notes",
    "Work order operation notes",
  ]);
  await expect(notes(setup, "Work order operation notes")).toBeDisabled();
  await expect(notes(setup, "Work order operation notes")).toHaveValue("");
  await notes(setup).fill("Use soft jaws");
  await row(setup, inspect).click();
  await expect(notes(setup)).toHaveValue("");
  await notes(setup).fill("Check the shoulder");
  await notes(setup).blur();
  await expect
    .poll(async () =>
      (await f.state()).items[0].fields.manufacturing.operations.map(
        (op) => op.partNotes,
      ),
    )
    .toEqual(["Use soft jaws", "Check the shoulder"]);
  await row(view, "Open WO-1001").click();
  await expect(notes(operations)).toHaveValue("Use soft jaws");
  await expect(notes(operations)).not.toBeEditable();
  await expect(headings(operations)).toHaveText([
    "Work order operation notes",
    "Part operation notes",
  ]);
  await expect(wo).toBeEditable();
  await expect(wo).toHaveValue("");
  await wo.fill("Use fixture 17");
  await row(operations, mill).click();
  await expect(row(operations, mill)).toHaveAttribute("aria-expanded", "false");
  await expect(millRow.getByText("Use fixture 17")).toBeVisible();

  await row(operations, inspect).click();
  await expect(notes(operations)).toHaveValue("Check the shoulder");
  await expect(wo).toHaveValue("");
  await wo.fill("Record first article");
  await picker.selectOption(second.workOrderId);
  await expect(picker).toHaveValue(second.workOrderId);
  await expect(notes(operations)).toHaveValue("Use soft jaws");
  await expect(wo).toHaveValue("");
  await expect(job).not.toContainText("Record first article");
  await wo.fill("Use fixture 23");
  await picker.selectOption(first.workOrderId);
  await expect(picker).toHaveValue(first.workOrderId);
  await expect(wo).toHaveValue("Use fixture 17");
  await page.reload();
  await expect(wo).toHaveValue("Use fixture 17");
  await row(operations, inspect).click();
  await expect(wo).toHaveValue("Record first article");
  await expect(millRow.getByText("Use fixture 17")).toBeVisible();
  await picker.selectOption(second.workOrderId);
  await expect(wo).toHaveValue("Use fixture 23");
  await expect(job.getByLabel("Work order notes", { exact: true })).toHaveValue(
    "",
  );
  await row(job, "Close work order").click();
  await expect(row(view, "Open WO-1001")).toContainText("Use fixture 17");
  await expect(row(view, "Open WO-1002")).toContainText("Use fixture 23");
  await page.goto("/inventory.html#manufacturing");
  const queue = page.locator(".shop-page");
  await expect(
    queue.locator(".shop-job").filter({ hasText: "WO-1001" }),
  ).toContainText("Use fixture 17");
  await expect(
    queue.locator(".shop-job").filter({ hasText: "WO-1002" }),
  ).toContainText("Use fixture 23");
  await expect(queue).not.toContainText("Record first article");
});

test("Work order details and operation notes save in sequence before completion", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL }, true);
  const first = await f.release();
  await page.goto(f.orderUrl(first.workOrderId));
  const job = page.getByRole("region", { name: "Work order WO-1001" });
  const wo = job.getByLabel("Work order operation notes", { exact: true });
  const order = job.getByLabel("Work order notes", { exact: true });
  const mill = job.getByRole("checkbox", { name: "Mill complete" });
  const millRow = job.getByRole("button", { name: "Operation 1, Mill" });
  let resume;
  const delayed = new Promise((resolve) => {
    resume = resolve;
  });
  let started = false;
  await page.route("**/api/inventory", async (route) => {
    if (
      !started &&
      route.request().method() === "POST" &&
      route.request().postDataJSON().note
    ) {
      started = true;
      await delayed;
    }
    await route.continue();
  });
  await wo.fill("Use jaws");
  await expect.poll(() => started).toBe(true);
  try {
    await expect(wo).toBeFocused();
    await wo.fill("Use jaws marked A");
    await order.fill("Ship the lot together");
    await mill.click({ timeout: 3000 });
    await expect(mill).not.toBeChecked();
  } finally {
    resume();
  }
  await expect(mill).toBeChecked();
  await expect(millRow).toContainText("Use jaws marked A");
  await expect(wo).toHaveValue("");
  await page.reload();
  await expect(order).toHaveValue("Ship the lot together");
  await expect(millRow).toContainText("Use jaws marked A");
  await millRow.click();
  await expect(wo).toHaveValue("Use jaws marked A");
  await expect(wo).not.toBeEditable();
  await mill.click();
  await expect(wo).toBeEditable();
  await wo.fill("");
  await millRow.click();
  await expect(millRow).toHaveAttribute("aria-expanded", "false");
  await expect(millRow).not.toContainText("Use jaws marked A");
  const [saved] = (await f.inventory()).workOrders;
  expect(saved.operations[0].note).toBe("");
  expect(saved.notes).toBe("Ship the lot together");
});
