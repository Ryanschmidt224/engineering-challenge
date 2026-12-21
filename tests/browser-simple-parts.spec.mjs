import { expect, test } from "@playwright/test";
const parts = "/api/project-engine/library";
const inventory = "/api/inventory";
const settings = "/api/project-engine/settings";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const uid = () => crypto.randomUUID();

async function fixture({ request, context, baseURL }, simple = true) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  async function write(path, data, method = "POST") {
    const result = await context.request.fetch(path, {
      method,
      headers: { origin: baseURL },
      data: { operationId: uid(), expectedRevision: null, ...data },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  async function enable(changes) {
    const current = await read(settings);
    return write(
      settings,
      { expectedRevision: current.revision, value: { ...current, ...changes } },
      "PATCH",
    );
  }
  const part = (name) =>
    write(parts, { details: { name, fields: { supply: "made" } } });
  return { read, write, enable, part };
}

test("Simple Mode keeps Parts usable without loading inventory and starts tracking selected pieces later", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, enable, part } = await fixture({ request, context, baseURL });
  for (const name of ["Spindle", "Jaw", "Cover"]) await part(name);
  const requests = [];
  page.on("request", (r) => {
    if (r.url().includes(inventory)) requests.push(r.method());
  });
  await page.setViewportSize({ width: 390, height: 745 });
  await page.goto("/items.html?owner=unassigned&stock=in&assign=manufacturing");
  const list = page.locator("#items-list");
  await expect(list.getByRole("row")).toHaveCount(3);
  const columns = page.locator("#items-head th");
  await expect(columns).toHaveText([
    "Item number",
    "Name",
    "Type",
    "Latest rev",
    "Where used",
  ]);
  await expect(button(page, "Bulk Select")).toBeHidden();
  await button(page, "Columns").click();
  await expect(page.locator("#items-columns-choices")).not.toContainText(
    /owner|qty|available|committed|in production/i,
  );
  await button(page, "Columns").click();
  await button(page, "Filters").click();
  await expect(page.locator("#items-criteria-choices")).not.toContainText(
    /owner|stock/i,
  );
  await button(page, "New item").click();
  await expect(
    page.getByRole("dialog", { name: "New item" }),
  ).not.toContainText(/vendor|inventory|owner/i);
  await button(page, "Cancel").click();
  expect(requests).toEqual([]);

  await enable({ showInventory: true });
  await page.goto("/items.html");
  await expect(list.getByRole("row")).toHaveCount(3);
  await expect(columns).toHaveText([
    "Item number",
    "Name",
    "Type",
    "Latest rev",
    "Qty",
    "Available",
    "Where used",
  ]);
  await button(page, "Bulk Select").click();
  await expect(page.getByRole("combobox", { name: "New owner" })).toBeHidden();
  const row = (name) => list.getByRole("row").filter({ hasText: name });
  for (const name of ["Spindle", "Jaw"])
    await row(name).getByRole("checkbox").check();
  await button(page, "Track inventory").click();
  const review = page.getByRole("form", { name: "Starting inventory" });
  await expect(review.getByRole("spinbutton")).toHaveCount(2);
  await review.getByRole("spinbutton").first().fill("4");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await button(review, "Cancel").click();
  expect(requests.filter((m) => m === "POST")).toHaveLength(0);
  await button(page, "Track inventory").click();
  await review.getByRole("spinbutton").first().fill("4");
  await button(review, "Start tracking").click();
  await expect(page.locator("#items-success")).toContainText(
    "Started inventory tracking for 2 parts",
  );
  expect(requests.filter((m) => m === "POST")).toHaveLength(1);
  const state = await read(inventory);
  expect(state.items.map((i) => [i.name, i.onHand]).sort()).toEqual([
    ["Jaw", 0],
    ["Spindle", 4],
  ]);
  expect(state.movements).toHaveLength(1);
  expect(state.movements[0]).toMatchObject({
    reason: "Opening balance",
    delta: 4,
  });
  expect(state.workOrders).toHaveLength(0);
  expect(state.orders).toHaveLength(0);
  await enable({ showInventory: false });
  await page.reload();
  await expect(list.getByRole("row")).toHaveCount(3);
  await expect(button(page, "Bulk Select")).toBeHidden();
  await enable({ showInventory: true });
  await page.reload();
  await expect(row("Jaw").locator('[data-field="qty"]')).toHaveText("0");
  await expect(row("Spindle").locator('[data-field="qty"]')).toHaveText("4");
  await button(page, "Bulk Select").click();
  await expect(list.getByRole("checkbox")).toHaveCount(1);
  await expect(row("Cover").getByRole("checkbox")).toBeVisible();
});

test("Stock onboarding resolves Workshop and native sources, preserves existing balances and retries safely", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, write, part, enable } = await fixture(
    { request, context, baseURL },
    false,
  );
  const family = uid(),
    product = uid();
  await write("/api/workshop", {
    entity: "family",
    record: { id: family, name: "Bearing units", kind: "part", fields: [] },
  });
  await write("/api/workshop", {
    entity: "product",
    expectedFamilyRevision: 1,
    record: {
      id: product,
      family_id: family,
      name: "Needle bearing",
      manufacturer: "Fixture",
      mpn: "NB12",
      field_values: {},
      supplier_links: [
        {
          supplier: "Supplier",
          url: "https://example.com/product",
          part_number: "NB12",
        },
      ],
    },
  });
  await part("Plate");
  await part("Shaft");
  const shaft = (await read(parts)).items.find((i) => i.name === "Shaft");
  await write(inventory, {
    action: "saveItem",
    expectedRevision: (await read(inventory)).revision,
    item: {
      name: shaft.name,
      partId: shaft.partId,
      unit: "pcs",
      initialQuantity: 7,
    },
  });
  await enable({ showPurchasing: false });
  await page.goto("/workshop.html?product=" + product);
  await expect(
    page.getByRole("heading", { name: "Needle bearing", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Supplier links", { exact: true })).toBeHidden();
  await button(page, "Edit product").click();
  await expect(button(page, "Add supplier link")).toBeHidden();
  await button(page, "Save product").click();
  await expect(page.locator("#workshop-status")).toHaveText("Saved.");
  expect(
    (await read("/api/workshop")).products.find((p) => p.id === product)
      .supplier_links[0].supplier,
  ).toEqual("Supplier");
  await page.goto("/items.html");
  await button(page, "Bulk Select").click();
  await page.getByRole("checkbox", { name: "Select all filtered" }).check();
  await button(page, "Track inventory").click();
  const review = page.getByRole("form", { name: "Starting inventory" });
  await expect(review).toContainText("1 already tracked or ineligible");
  await expect(review.getByRole("spinbutton")).toHaveCount(2);
  await review
    .getByRole("spinbutton", { name: "Starting quantity for NB12" })
    .fill("6");
  const pending = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith(inventory),
  );
  await button(review, "Start tracking").click();
  const data = (await pending).postDataJSON();
  await expect(page.locator("#items-success")).toContainText(
    "Started inventory tracking for 2 parts",
  );
  const replay = await write(inventory, data);
  expect(replay.items).toHaveLength(3);
  expect(replay.items.find((i) => i.productId === product).onHand).toBe(6);
  expect(replay.items.find((i) => i.partId === shaft.partId).onHand).toBe(7);
  expect(replay.movements).toHaveLength(2);
});

test("A stale source rejects every starting quantity without posting a partial balance", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, part, enable } = await fixture({ request, context, baseURL });
  await part("Housing");
  await part("Drive");
  await enable({ showInventory: true });
  await page.goto("/items.html");
  await button(page, "Bulk Select").click();
  await page.getByRole("checkbox", { name: "Select all filtered" }).check();
  await button(page, "Track inventory").click();
  await part("New standalone part");
  await button(page, "Start tracking").click();
  await expect(page.locator(".bulk-error")).toContainText("Refresh Parts");
  expect((await read(inventory)).items).toHaveLength(0);
});
