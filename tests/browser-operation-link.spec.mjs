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
  const setup = await write(
    base + "/items/" + itemId + "/manufacturing",
    {
      expectedRevision: item.revision,
      occurrenceId,
      plan: { workOrders, operations, builds: [], quantity: null, rate: null },
    },
    "PATCH",
  );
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
        wrongOrder.searchParams.set("operation", crypto.randomUUID());
        await page.goto(wrongOrder.href);
        await expect(
          page.getByText("This operation is not part of this work order."),
        ).toBeVisible();
        await expect(
          page.locator('.mfg-reveal[aria-expanded="true"]'),
        ).toHaveCount(0);
        wrongOrder.searchParams.set("workOrder", "invalid");
        wrongOrder.searchParams.set("operation", f.operations[1].id);
        await page.goto(wrongOrder.href);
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
  const part = view.getByLabel("Part notes", { exact: true });
  const order = view.getByLabel("Work order notes", { exact: true });
  const job = view.locator(".wo-dialog-host");
  const mill = job.getByRole("checkbox", { name: "Mill complete" });
  const saved = async (id) =>
    (await f.inventory()).workOrders.find((row) => row.id === id);

  await page.goto(f.orderUrl(first.workOrderId));
  await expect(picker).toHaveValue(first.workOrderId);
  await expect(view.getByRole("dialog")).toHaveCount(0);
  await expect(mill).not.toBeChecked();
  await expect(mill).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await part.fill("Use soft jaws for this part");
  await part.blur();
  await expect
    .poll(async () => (await f.state()).items[0].fields.manufacturing.partNotes)
    .toBe("Use soft jaws for this part");
  await order.fill("Hold this batch for inspection");
  await order.blur();
  await expect
    .poll(async () => (await saved(first.workOrderId)).notes)
    .toBe("Hold this batch for inspection");
  await mill.click();
  await expect(mill).toBeChecked();

  await picker.selectOption({ label: "WO-1002" });
  await expect(picker).toHaveValue(second.workOrderId);
  await expect(part).toHaveValue("Use soft jaws for this part");
  await expect(order).toHaveValue("");
  await expect(mill).not.toBeChecked();
  await order.fill("Ship these separately");
  await picker.selectOption({ label: "WO-1001" });
  await expect(picker).toHaveValue(first.workOrderId);
  await expect(order).toHaveValue("Hold this batch for inspection");
  await expect(mill).toBeChecked();
  await page.reload();
  await expect(part).toHaveValue("Use soft jaws for this part");
  await expect(order).toHaveValue("Hold this batch for inspection");
  await page.goto(f.orderUrl(second.workOrderId));
  await expect(part).toHaveValue("Use soft jaws for this part");
  await expect(order).toHaveValue("Ship these separately");
  await expect(mill).not.toBeChecked();
});
