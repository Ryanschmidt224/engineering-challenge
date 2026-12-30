import { test, expect } from "@playwright/test";

const btn = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function begin({ page, context, request, baseURL }, withStock) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get("/api/inventory")).json();
  if (withStock) {
    const response = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        action: "saveItem",
        item: {
          sku: "A1",
          name: "Linear slide",
          unit: "pcs",
          initialQuantity: 5,
          unitCents: 700,
          sellCents: 1260,
          leadDays: 5,
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/inventory.html#quotes");
  await page
    .getByRole("link", { name: "New customer quote", exact: true })
    .click();
  await field(page, "Customer").fill("Sample Tool & Machine");
  return read;
}
test("Mixed quote shares stock, restores saved lines and releases estimates on removal", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  const rows = page.locator("details.sale-entry");
  const custom = rows.nth(0),
    shelf = rows.nth(1),
    service = rows.nth(2);
  await expect(custom.locator(".sale-metrics")).toContainText("$10.00");
  await field(custom, "Quantity").fill("4");
  await field(custom, "Approval group").fill("Design");
  await btn(custom, "Duplicate").click();
  await field(shelf, "Line type").selectOption("stock");
  await expect(field(shelf, "Unit price ($)")).toHaveValue("12.6");
  await field(shelf, "Approval group").fill("");
  await field(shelf, "Quantity").fill("3");
  await field(shelf, "Unit price ($)").fill("12.50");
  await expect(shelf.locator(".sale-stock")).toContainText("From stock1");
  await expect(shelf.locator(".sale-stock")).toContainText("To buy2");
  await expect(shelf.locator(".sale-choice").nth(1)).toContainText(
    "5 workdays",
  );
  await field(shelf, "Priority 1").check();
  await expect(field(custom, "Standard")).toBeChecked();
  await btn(page, "Add line").click();
  await field(service, "Line type").selectOption("service");
  await field(service, "Description").fill("Fixture design");
  await field(service, "Unit price ($)").fill("145");
  await field(service, "Lead time (workdays)").fill("7");
  await field(service, "Approval group").fill("Design");
  await field(service, "Cost for all units ($)").fill("100");
  await expect(service.locator(".sale-metrics")).toContainText("7 workdays");
  await expect(page.locator(".sale-metrics").last()).toContainText("$222.50");
  await page.setViewportSize({ width: 360, height: 780 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(service.locator("summary").first()).toContainText(
    "Fixture design",
  );
  await shelf.locator("summary").first().click();
  await expect(field(shelf, "Unit price ($)")).toHaveValue("12.5");
  await expect(field(shelf, "Priority 1")).toBeChecked();
  const state = await read();
  expect(state.items[0]).toMatchObject({
    onHand: 5,
    reserved: 0,
    sellCents: 1260,
  });
  expect(state.quotes[0].lines).toMatchObject([
    { kind: "custom", quantity: 4, totalCents: 4000, group: "Design" },
    {
      kind: "stock",
      quantity: 3,
      totalCents: 3750,
      fromStock: 1,
      days: 5,
      group: "",
    },
    {
      kind: "service",
      quantity: 1,
      totalCents: 14500,
      days: 7,
      group: "Design",
      costCents: 10000,
    },
  ]);
  await btn(custom, "Remove").click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".sale-stock")).toContainText(
    "From stock3",
  );
  await expect(rows.first().locator("summary").first()).toContainText(
    "Ready now",
  );
  await btn(page, "Undo").click();
  await expect(rows).toHaveCount(3);
  await expect(shelf.locator(".sale-stock")).toContainText("From stock1");
});
test("Standalone work can be quoted without an inventory item", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, false);
  await expect(field(page, "Line type")).toHaveValue("service");
  await field(page, "Description").fill("Drawing review");
  await field(page, "Unit price ($)").fill("80");
  await field(page, "Lead time (workdays)").fill("2");
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  const state = await read();
  expect(state.items).toHaveLength(0);
  expect(state.quotes[0].lines[0]).toMatchObject({
    kind: "service",
    days: 2,
    totalCents: 8000,
  });
});

test("New quotes defer dates and can resume a partial line from the register", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL });
  await expect(page.locator(".sale-editor input[type=date]")).toHaveCount(0);
  await field(page, "Description").fill("Custom bracket");
  await field(page, "Unit price ($)").fill("13.456");
  await field(page, "Quantity").fill("");
  const register = page.getByRole("link", { name: "All quotes", exact: true });
  await register.click();
  const dialog = page.getByRole("dialog", {
    name: "Save this quote as a draft?",
  });
  await expect(dialog).toBeVisible();
  await btn(dialog, "Continue editing").click();
  await expect(field(page, "Description")).toHaveValue("Custom bracket");
  expect((await read()).quotes).toHaveLength(0);
  await register.click();
  await btn(dialog, "Save draft and leave").click();
  const draft = page.locator(".sale-row");
  await expect(draft).toContainText("Incomplete draft");
  await draft.click();
  await expect(field(page, "Quantity")).toHaveValue("");
  await expect(field(page, "Unit price ($)")).toHaveValue("13.456");
  await expect(field(page, "Description")).toHaveValue("Custom bracket");
  await expect(field(page, "Customer")).toHaveValue("Sample Tool & Machine");
  await expect(field(page, "Requested ready date")).toBeVisible();
  await expect(field(page, "Line ready by")).toBeVisible();
  await field(page, "Valid through").fill("2090-01-10");
  await field(page, "Quantity").fill("2");
  await field(page, "Unit price ($)").fill("17");
  await field(page, "Lead time (workdays)").fill("1");
  await btn(page, "Customer preview").click();
  await expect(page.locator(".sale-paper")).toContainText("$34.00");
  const { quotes } = await read();
  expect(quotes).toHaveLength(1);
  expect(quotes[0].worksheet).toBeUndefined();
  expect(quotes[0].valid).toBe("2090-01-10");
});

test("Back, refresh and tab changes guard edits, and a failed save keeps the editor", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  await expect(page.locator(".sale-metrics")).toContainText("$10.00");
  await page.goBack();
  const dialog = page.getByRole("dialog", {
    name: "Save this quote as a draft?",
  });
  await btn(dialog, "Continue editing").click();
  await expect(page).toHaveURL(/quote=new/);
  const refresh = page.locator("#inventory-refresh");
  await refresh.click();
  await btn(dialog, "Continue editing").click();
  page.once("dialog", async (warning) => {
    expect(warning.type()).toBe("beforeunload");
    await warning.accept();
  });
  await page.reload();
  await expect(field(page, "Customer")).toHaveValue("Sample Tool & Machine");
  const tab = page
    .locator(
      '[data-section-nav="orders"] a[data-destination="customer-orders"]',
    )
    .first();
  await tab.click();
  await page.route("**/api/inventory", (route) =>
    route.fulfill({ status: 409, json: { error: "Save conflict" } }),
  );
  await btn(dialog, "Save draft and leave").click();
  await expect(dialog).toContainText("Save conflict");
  await btn(dialog, "Continue editing").click();
  await expect(field(page, "Customer")).toHaveValue("Sample Tool & Machine");
  await page.unroute("**/api/inventory");
  await tab.click();
  await btn(dialog, "Discard changes").click();
  await expect(page).toHaveURL(/#customer-orders/);
  expect((await read()).quotes).toHaveLength(0);
  await page.goto("/inventory.html?quote=new#quotes");
  await expect(field(page, "Customer")).toHaveValue("");
  await page.getByRole("link", { name: "All quotes", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "New customer quote", exact: true }),
  ).toBeVisible();
});

test("Save and leave prices a complete draft once, and discard keeps the last saved values", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  await expect(page.locator(".sale-metrics")).toContainText("$10.00");
  const register = page.getByRole("link", { name: "All quotes", exact: true });
  await register.click();
  await btn(page, "Save draft and leave").click();
  await expect(page.locator(".sale-row")).toContainText("$10.00");
  await page.goBack();
  await expect(field(page, "Customer")).toHaveValue("Sample Tool & Machine");
  await field(page, "Customer").fill("Unsaved customer");
  await register.click();
  await btn(page, "Discard changes").click();
  await expect(page.locator(".sale-row")).toContainText(
    "Sample Tool & Machine",
  );
  const { quotes } = await read();
  expect(quotes).toHaveLength(1);
  expect(quotes[0]).toMatchObject({ stage: "draft", totalCents: 1000 });
});

test("An expired sign-in preserves the quote only for the original account", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  await begin({ page, context, request, baseURL }, true);
  await expect(page.locator(".sale-metrics")).toContainText("$10.00");
  await page.route("**/api/inventory", (route) =>
    route.fulfill({ status: 401, json: { error: "Owner sign-in required" } }),
  );
  await btn(page, "Save draft").click();
  await expect(page.locator(".sale-editor")).toHaveCount(0);
  await expect(page.locator("#inventory-error")).toContainText("Sign in");
  await page.unroute("**/api/inventory");
  await page.route("**/api/inventory", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({
      response,
      json: { ...data, account: "different-account" },
    });
  });
  await page.reload();
  await expect(field(page, "Customer")).toHaveValue("");
  await page.unroute("**/api/inventory");
  await page.reload();
  await expect(field(page, "Customer")).toHaveValue("Sample Tool & Machine");
});

test("A new part still needs its own costs after worksheet save or tab recovery", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  const state = await read();
  const response = await context.request.post("/api/inventory", {
    headers: { origin: baseURL },
    data: {
      action: "saveItem",
      operationId: crypto.randomUUID(),
      expectedRevision: state.revision,
      item: {
        sku: "B2",
        name: "Replacement",
        unit: "pcs",
        initialQuantity: 4,
        unitCents: 1400,
        sellCents: 3200,
        leadDays: 2,
      },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { itemId } = await response.json();
  page.once("dialog", (warning) => warning.accept());
  await page.reload();
  const part = field(page, "Part");
  const material = field(page, "Material and parts ($/unit)");
  await expect(material).toHaveValue("7");
  if (!(await material.isVisible()))
    await page.locator("summary").filter({ hasText: "Cost & margin" }).click();
  await material.fill("98");
  const check = "**/api/inventory?view=quote*";
  const unavailable = (route) =>
    route.fulfill({ status: 503, json: { error: "Part data unavailable" } });
  await page.route(check, unavailable);
  await part.selectOption(itemId);
  await expect(btn(page, "Retry")).toBeVisible();
  await page.getByRole("link", { name: "All quotes", exact: true }).click();
  await btn(page, "Save draft and leave").click();
  await expect(page.locator(".sale-row")).toContainText("Incomplete draft");
  expect((await read()).quotes[0].worksheet[0]).toMatchObject({
    stockId: itemId,
    material: null,
    needsCostDefaults: true,
  });
  await page.unroute(check);
  await page.locator(".sale-row").click();
  await expect(material).toHaveValue("14");
  await expect(page.locator(".sale-metrics")).toContainText("$20.00");
  await field(page, "Line type").selectOption("stock");
  await page.route(check, unavailable);
  await part.selectOption(state.items[0].id);
  await expect(btn(page, "Retry")).toBeVisible();
  await field(page, "Unit price ($)").fill("23");
  await page.unroute(check);
  page.once("dialog", (warning) => warning.accept());
  await page.reload();
  await expect(material).toHaveValue("7");
  await expect(field(page, "Unit price ($)")).toHaveValue("23");
  await btn(page, "Customer preview").click();
  await expect(page.locator(".sale-paper")).toContainText("$23.00");
  expect((await read()).quotes[0].lines[0]).toMatchObject({
    fixedCents: 2300,
    material: 7,
  });
});

test("Commissioning can follow equipment and keeps its dependency on reload", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const read = await begin({ page, context, request, baseURL }, true);
  const rows = page.locator("details.sale-entry");
  await field(rows.first(), "Quantity").fill("6");
  await btn(page, "Add line").click();
  const service = rows.nth(1);
  await field(service, "Line type").selectOption("service");
  await field(service, "Description").fill("Commission");
  await field(service, "Unit price ($)").fill("145");
  await field(service, "Lead time (workdays)").fill("2");
  await field(service, "Start service").selectOption("1");
  await expect(service.locator(".sale-metrics")).toContainText("7 workdays");
  await btn(page, "Save draft").click();
  await expect(
    page.getByRole("heading", { name: "Q-1001 · Rev A" }),
  ).toBeVisible();
  await page.reload();
  await expect(field(service, "Start service")).toHaveValue("1");
  expect((await read()).quotes[0].lines[1]).toMatchObject({
    requiresLine: 1,
    days: 7,
    leadDays: 2,
  });
});
