import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const uid = () => crypto.randomUUID();

async function setup({ page, context, request, baseURL }) {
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
  const { revision } = await write(
    route + "/items/" + itemId + "/manufacturing",
    part.revision,
    {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: uid(),
            title: "Mill",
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
  await post({
    action: "transferStock",
    itemId: stockId,
    fromLocation: "A1",
    toLocation: "B2",
    quantity: 2.5,
  });
  const order = await post({
    action: "releaseWorkOrder",
    projectId: project,
    itemId,
    occurrenceId,
    projectRevision: revision,
    quantity: 4,
  });
  const workOrderId = order.workOrderId;
  const url =
    "/project.html?" +
    new URLSearchParams({
      project,
      item: itemId,
      occurrence: occurrenceId,
      workOrder: workOrderId,
    });
  const dialog = page.getByRole("region", { name: "Work order WO-1001" });
  const quantity = dialog.getByLabel("Material quantity");
  const material = dialog.locator(".wo-material");
  const submit = async (name, value) => {
    await quantity.fill(value);
    await button(dialog, name).click();
    await expect(quantity).toHaveCount(0);
  };
  return {
    dialog,
    material,
    quantity,
    submit,
    stockId,
    url,
    inventory,
    post,
    route,
    itemId,
    occurrenceId,
    workOrderId,
    read,
    write,
  };
}

test("work order materials track requirements, bin consumption and unused reservations through completion", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await setup({ page, context, request, baseURL });
  const { dialog, material, submit, stockId } = f;
  await page.goto(f.url);
  await button(dialog, "Materials").click();
  await expect(
    dialog.locator(".mfg-chain-row .mfg-state input[type=checkbox]"),
  ).toBeDisabled();
  await button(dialog, "Add material").click();
  const picker = dialog.getByLabel("Stock item", { exact: true });
  await expect(picker.locator("option")).toHaveCount(2);
  await picker.selectOption(stockId);
  await submit("Save requirement", "9");
  await expect(material).toContainText("Short now · 1 ft");
  await expect(
    dialog.locator('[aria-label="Work order details"]'),
  ).toContainText("Needs material");
  await button(material, "Edit required").click();
  await submit("Save requirement", "7");
  await expect(material).not.toContainText("Short now");
  await button(material, "Reserve").click();
  await submit("Reserve stock", "6");
  await expect(material).toContainText("2 ft available");
  await button(material, "Consume").click();
  await dialog.getByLabel("From bin").selectOption("B2");
  await expect(f.quantity).toHaveAttribute("max", "2.5");
  await submit("Consume stock", "1.25");
  await expect(material).toContainText("6.75 ft on hand");
  await expect(material.locator("dd")).toHaveText([
    "7 ft",
    "4.75 ft",
    "1.25 ft",
    "5.75 ft",
  ]);
  await button(material, "Release").click();
  await submit("Release stock", "0.75");
  await expect(material).toContainText("2.75 ft available");
  await dialog.locator(".wo-material-history summary").click();
  await expect(dialog.locator(".wo-material-history")).toContainText("B2");
  await dialog.screenshot({ path: info.outputPath("materials.png") });
  await button(dialog, "General").click();
  await expect(dialog.locator(".mfg-hint")).toContainText(
    "unused reservations",
  );
  await dialog
    .locator(".mfg-chain-row .mfg-state input[type=checkbox]")
    .click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/project\.html\?.*show=manufacturing$/);
  const saved = await f.inventory();
  const stock = saved.items.find((item) => item.id === stockId);
  expect(stock).toMatchObject({
    onHand: 6.75,
    available: 6.75,
    reserved: 0,
    locations: [{ location: "B2", quantity: 1.25 }],
  });
  expect(saved.workOrders[0].materials).toEqual([
    expect.objectContaining({ required: 7, reserved: 0, consumed: 1.25 }),
  ]);
  await page.goto(f.url + "&materials=" + stockId);
  await expect(button(dialog, "Materials")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(dialog.locator(".wo-material-selected")).toContainText(
    "Aluminum bar",
  );
  await expect(button(dialog, "Consume")).toHaveCount(0);
  await dialog.locator(".wo-material-history summary").click();
  await expect(dialog).toContainText("Automatic release");
});

test("material reservations survive conflicts, remain separate from part editing, and disappear when inventory is hidden", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await setup({ page, context, request, baseURL });
  const { dialog, material, quantity, stockId } = f;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(f.url + "&materials=");
  await button(dialog, "Add material").click();
  await dialog.getByLabel("Stock item", { exact: true }).selectOption(stockId);
  await f.submit("Reserve now", "2");
  await expect(material).toContainText("6 ft available");
  await button(material, "Consume").click();
  await quantity.fill("0.5");
  await button(dialog, "General").click();
  await expect(dialog).toContainText("Save or discard");
  await f.post({
    action: "workMaterial",
    workOrderId: f.workOrderId,
    stockId,
    kind: "release",
    quantity: 1,
  });
  await button(dialog, "Consume stock").click();
  await button(dialog, "Discard changes and refresh").click();
  await expect(material).toContainText("7 ft available");
  await expect(material).toContainText("8 ft on hand");
  await button(material, "Consume").click();
  await expect(quantity).toHaveAttribute("max", "1");
  await dialog.screenshot({ path: info.outputPath("materials-mobile.png") });
  expect(
    await dialog
      .locator(".mfg-sheet")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button(dialog, "Cancel").click();
  await button(dialog, "Close work order").click();
  await button(page, "Done editing").click();
  await page.goto(f.url + "&materials=" + stockId);
  await expect(material).toContainText("Aluminum bar");
  await expect(page).toHaveURL(/inventory\.html\?job=.*#manufacturing$/);
  await expect(button(material, "Release")).toBeEnabled();
  await expect(
    page.getByRole("region", { name: "Manufacturing setup" }),
  ).toHaveCount(0);
  const settings = "/api/project-engine/settings";
  const values = await f.read(settings);
  await f.write(
    settings,
    values.revision,
    { value: { ...values, showInventory: false } },
    "PATCH",
  );
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(button(dialog, "Materials")).toHaveCount(0);
  await expect(dialog).not.toContainText("Aluminum bar");
});

test("a revision hold allows whole-piece planning and releases but blocks consumption", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await setup({ page, context, request, baseURL });
  const { dialog, material, quantity, route, itemId, occurrenceId } = f;
  const { itemId: stockId } = await f.post({
    action: "saveItem",
    item: { sku: "RING", name: "Lock ring", unit: "pcs", initialQuantity: 6 },
  });
  await f.write(
    route + "/items/" + itemId + "/releases",
    (await f.read(route + "/state")).project.revision,
    {
      occurrenceId,
      whatChanged: "Move the ring groove.",
      whyChanged: "Leave room for a shim.",
      fileIds: [],
    },
  );
  await page.goto(f.url + "&materials=");
  await expect(dialog).toContainText("Consumption is on hold");
  await button(dialog, "Add material").click();
  await dialog.getByLabel("Stock item", { exact: true }).selectOption(stockId);
  await quantity.fill("1.5");
  await expect(button(dialog, "Reserve now")).toBeDisabled();
  await f.submit("Reserve now", "4");
  await expect(button(material, "Consume")).toBeDisabled();
  await button(material, "Release").click();
  await f.submit("Release stock", "4");
  await button(material, "Edit required").click();
  await f.submit("Save requirement", "0");
  await expect(material).toHaveCount(0);
  const saved = await f.inventory();
  expect(saved.workOrders[0].materials).toEqual([]);
  expect(saved.items.find((row) => row.id === stockId)).toMatchObject({
    onHand: 6,
    reserved: 0,
    available: 6,
  });
});
