import { test, expect } from "@playwright/test";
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
      details: [],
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
  await expect(rows.first()).toContainText("WO-1001");
  await expect(rows.first().getByRole("link")).toHaveAttribute(
    "href",
    /workOrder=.+/,
  );
  await page.getByLabel("Search tasks").fill("wo-1002");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("11 pcs");
  const finish = rows.first().getByRole("button", { name: "Complete" });
  await finish.click();
  await expect(rows.first()).toContainText("Inspect");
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
  await expect(rows.first()).toContainText("WO-1001");
  expect((await inventory()).items[0].onHand).toBe(8);
  await finish.click();
  await expect(rows.first()).toContainText("Inspect");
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
