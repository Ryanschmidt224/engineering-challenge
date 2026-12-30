import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const input = (root, name) => root.getByLabel(name, { exact: true });
const table = (root, name) => root.getByRole("table", { name, exact: true });
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function fixture({ request, context, baseURL }, location = "Rack A") {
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
        data: { ...data, operationId: crypto.randomUUID() },
        headers: { origin: baseURL },
      }),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const inventory = async (command) =>
    call("/api/inventory", {
      ...command,
      expectedRevision: (await call("/api/inventory")).revision,
    });
  const { itemId: stockId } = await inventory({
    action: "saveItem",
    item: {
      name: "Bar stock",
      sku: "AL-10",
      unit: "ft",
      location,
      initialQuantity: 10,
    },
  });
  return {
    call,
    inventory,
    stockId,
    href: "/inventory.html?stock=" + stockId + "#stock",
  };
}

test("transfer and count one location without changing the other balance", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { href } = await fixture({ request, context, baseURL });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(href);
  await button(page, "Transfer stock").click();
  const dialog = page.getByRole("dialog");
  await expect(input(dialog, "From location")).toHaveValue("Rack A");
  await input(dialog, "To location").fill("Rack B");
  await input(dialog, "Quantity").fill("3.25");
  await input(dialog, "Reason (optional)").fill("At the saw");
  await fits(page);
  await button(dialog, "Save transfer").click();
  const tabs = page.getByRole("tablist", { name: "Stock sections" });
  const locations = tabs.getByRole("tab", { name: "Stock by location" });
  const history = tabs.getByRole("tab", { name: "Stock history" });
  await expect(tabs.getByRole("tab")).toHaveText([
    "Stock by location (2)",
    "Stock history (2)",
  ]);
  await expect(locations).toHaveAttribute("aria-selected", "true");
  const bins = table(page, "Stock by location");
  await expect(bins).toContainText("6.75 ft");
  await expect(bins).toContainText("3.25 ft");
  await expect(page.locator(".stock-facts")).toContainText("On hand10 ft");
  await expect(table(page, "Stock history")).toHaveCount(0);
  await locations.press("ArrowRight");
  await expect(history).toBeFocused();
  await expect(bins).toHaveCount(0);
  await expect(table(page, "Stock history")).toContainText("Rack A → Rack B");
  await button(page, "Adjust stock").click();
  await input(dialog, "Action").selectOption("Correction");
  await input(dialog, "Location").selectOption("Rack B");
  await input(dialog, "Counted quantity").fill("2");
  await input(dialog, "Reason").fill("Count at the saw");
  await button(dialog, "Save adjustment").click();
  await expect(page.locator(".stock-facts")).toContainText("On hand8.75 ft");
  await expect(history).toHaveText("Stock history (3)");
  await page.reload();
  await expect(history).toHaveAttribute("aria-selected", "true");
  await expect(table(page, "Stock history")).toContainText("-1.25 ft");
  await locations.click();
  await expect(bins).toContainText("6.75 ft");
  await expect(bins).toContainText("2 ft");
  await fits(page);
  await button(page, "Edit item").click();
  await expect(input(dialog, "Location")).toHaveJSProperty("readOnly", true);
  await button(dialog, "Cancel").click();
  await button(page, "Back to stock").click();
  await input(page, "Search stock").fill("AL-10 rack b");
  await expect(table(page, "Stock items")).toContainText("Rack B");
  await expect(page.getByRole("link", { name: "Plan supply" })).toHaveAttribute(
    "href",
    "/inventory.html#planning",
  );
  await fits(page);
});

test("an unnamed default can receive stock back from a named location", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { href } = await fixture({ request, context, baseURL }, "");
  await page.goto(href);
  const dialog = page.getByRole("dialog");
  await button(page, "Adjust stock").click();
  await input(dialog, "Action").selectOption("Receive");
  await input(dialog, "Location").selectOption({ label: "New location…" });
  await input(dialog, "New location").fill("Cage");
  await input(dialog, "Quantity").fill("2");
  await input(dialog, "Reason").fill("Return");
  await button(dialog, "Save adjustment").click();
  await expect(table(page, "Stock by location")).toContainText("Cage");
  await button(page, "Transfer stock").click();
  await input(dialog, "From location").selectOption("Cage");
  await input(dialog, "Move to unassigned").check();
  await input(dialog, "Quantity").fill("2");
  await button(dialog, "Save transfer").click();
  await expect(table(page, "Stock history")).toContainText("Cage → Unassigned");
  await expect(
    page.getByRole("tablist", { name: "Stock sections" }),
  ).toHaveCount(0);
  await expect(table(page, "Stock by location")).toHaveCount(0);
  await expect(page.locator(".stock-facts")).toContainText("On hand12 ft");
});

test("reservations reduce availability once and shortages link to work order materials", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { call, inventory, stockId } = await fixture({
    request,
    context,
    baseURL,
  });
  const engine = "/api/project-engine";
  const { projectId, itemId, occurrenceId, revision } = await call(
    engine + "/library",
    {
      expectedRevision: null,
      details: { name: "Guide plate", fields: { supply: "made" } },
    },
  );
  const base = engine + "/projects/" + projectId;
  const part = base + "/items/" + itemId;
  await call(
    part + "/manufacturing",
    {
      expectedRevision: revision,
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
        quantity: null,
        rate: null,
      },
    },
    "PATCH",
  );
  const { partId } = await call(part + "/changes");
  const { workOrderId } = await inventory({
    action: "releaseWorkOrder",
    partId,
    occurrenceId,
    quantity: 3,
    projectRevision: (await call(base + "/state")).project.revision,
  });
  for (const [kind, quantity] of [
    ["require", 12],
    ["reserve", 6],
    ["consume", 2],
  ])
    await inventory({
      action: "workMaterial",
      workOrderId,
      stockId,
      kind,
      quantity,
    });
  const order = (await call("/api/inventory")).workOrders.find(
    (job) => job.id === workOrderId,
  );
  await page.goto("/inventory.html#stock");
  await button(page, "Order shortages").click();
  await input(page, "Search stock").fill(order.number);
  const row = table(page, "Stock items").locator("tbody tr");
  for (const [label, value] of Object.entries({
    "On hand": 8,
    Reserved: 4,
    Available: 4,
    Projected: -2,
    Shortage: 2,
  }))
    await expect(row.locator('td[data-label="' + label + '"]')).toHaveText(
      value + " ft",
    );
  await row.getByRole("link", { name: "Bar stock" }).click();
  const materials = table(page, "Material requirements");
  await expect(materials).toContainText("Guide plate");
  await expect(materials.locator('td[data-label="Remaining"]')).toHaveText(
    "10 ft",
  );
  const target = materials.getByRole("link", { name: order.number });
  await expect(target).toHaveAttribute(
    "href",
    "/inventory.html?job=" +
      workOrderId +
      "&run=1&materials=" +
      stockId +
      "#manufacturing",
  );
  await target.click();
  await expect(page.locator(".wo-materials")).toContainText("Bar stock");
});
