import { expect, test } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";

const directory = "/api/project-engine/library";
const groups = "/api/project-engine/part-organization";
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function fixture({ request, context, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request,
    headers = { origin: new URL(baseURL).origin };
  const read = async (url) => (await api.get(url)).json();
  async function write(url, data, method = "post") {
    const result = await api[method](url, { headers, data });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const add = (name) =>
    write(directory, {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      details: { name },
    });
  return { read, write, add };
}

test("classify from inventory, browse collections and add from common stock without moving inventory", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, write, add } = await fixture({ request, context, baseURL });
  await add("Dowel");
  await add("Tool plate");
  const original = (await read(directory)).items.find(
    (item) => item.name === "Dowel",
  );
  const ledger = await write("/api/inventory", {
    action: "saveItem",
    operationId: crypto.randomUUID(),
    expectedRevision: (await read("/api/inventory")).revision,
    item: {
      partId: original.partId,
      projectId: original.projectId,
      itemId: original.itemId,
      name: "Dowel",
      unit: "pcs",
      initialQuantity: 10,
      minStock: 2,
    },
  });
  await page.goto("/inventory.html?stock=" + ledger.itemId + "#stock");
  const common = page.getByRole("checkbox", {
    name: "Common stock",
    exact: true,
  });
  await common.check();
  await expect(
    page.getByText(
      "Included in Common stock. Reorder settings are unchanged.",
      { exact: true },
    ),
  ).toBeVisible();
  const organization = await read(groups);
  expect(organization.commonStock).toEqual([original.partId]);
  await write(
    groups,
    {
      ...organization,
      collections: [
        {
          id: "bench",
          name: "Bench",
          description: "",
          partIds: [original.partId],
        },
      ],
    },
    "put",
  );

  const id = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + id;
  const created = await write(base, {
    expectedRevision: null,
    operationId: crypto.randomUUID(),
    name: "Dowel fixture",
  });
  const plate = await write(base + "/items", {
    expectedRevision: created.revision,
    operationId: crypto.randomUUID(),
    details: { name: "Plate" },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/project.html?project=" + id);
  await openProjectNavigation(page);
  const tree = page.getByRole("navigation", { name: "Feature tree" });
  await button(tree, "Actions for Plate").click();
  await page
    .getByRole("menuitem", { name: "Add component", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Add component",
    exact: true,
  });
  await button(editor, "Collections").click();
  await expect(editor.getByLabel("Collection", { exact: true })).toHaveValue(
    "bench",
  );
  await expect(editor.getByRole("button", { name: /Dowel/ })).toHaveCount(1);
  await expect(editor.getByRole("button", { name: /Tool plate/ })).toHaveCount(
    0,
  );
  await button(editor, "Common stock").click();
  await editor.getByRole("button", { name: /Dowel/ }).click();
  await expect(editor.getByLabel("Parent subassembly")).toHaveValue(
    plate.occurrenceId,
  );
  await editor.getByLabel("Quantity", { exact: true }).fill("2");
  expect(
    await editor.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await button(editor, "Add to assembly").click();
  await expect(editor).toBeHidden();
  const state = await read(base + "/state");
  expect(
    state.items.find((item) => item.id === plate.itemId).is_assembly,
  ).toBeTruthy();
  expect(
    state.occurrences.find((row) => row.parent_id === plate.occurrenceId)
      .quantity,
  ).toBe(2);
  const current = await read("/api/inventory");
  expect(current.items[0]).toMatchObject({ onHand: 10, minStock: 2 });
  expect(current.orders).toHaveLength(0);
});

test("Parts can place a standalone part directly into another standalone part", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, add } = await fixture({ request, context, baseURL });
  await add("Plate");
  await add("Dowel");
  const parts = (await read(directory)).items;
  const parent = parts.find((item) => item.name === "Plate");
  await page.goto("/items.html");
  const row = page.locator("#items-list tr").filter({ hasText: "Dowel" });
  await button(row, "Add to").click();
  await page
    .getByRole("menuitem", { name: "Add to assembly", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Add to assembly",
    exact: true,
  });
  await expect(editor.getByLabel("Assembly", { exact: true })).toHaveValue(
    "part:" + parent.partId,
  );
  await editor.getByLabel("Quantity", { exact: true }).fill("3");
  await button(editor, "Add to assembly").click();
  await expect(editor).toBeHidden();
  const saved = (await read(directory)).items;
  expect(
    saved.find((item) => item.partId === parent.partId).is_assembly,
  ).toBeTruthy();
  expect(saved.find((item) => item.name === "Dowel").uses).toEqual([
    expect.objectContaining({ parentId: parent.occurrenceId, quantity: 3 }),
  ]);
});

test("an unnumbered catalog choice keeps its stock designation after first use in a Parts assembly", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, write, add } = await fixture({ context, request, baseURL });
  await add("Housing");
  const productId = crypto.randomUUID(),
    familyId = crypto.randomUUID();
  await write("/api/workshop", {
    entity: "family",
    expectedRevision: null,
    record: { id: familyId, name: "Guide bearings", kind: "part", fields: [] },
  });
  await write("/api/workshop", {
    entity: "product",
    expectedRevision: null,
    expectedFamilyRevision: 1,
    record: {
      id: productId,
      family_id: familyId,
      name: "Pilot bearing",
      mpn: "PB12",
      supplier_links: [],
      field_values: {},
    },
  });
  const housing = (await read(directory)).items.find(
    (item) => item.name === "Housing",
  );
  const organization = await read(groups);
  await write(
    groups,
    { ...organization, commonStock: ["catalog:" + productId] },
    "put",
  );
  await page.goto("/project.html?partId=" + housing.partId);
  const components = page.locator('[data-section="components"]');
  await expect(page.getByRole("tab", { name: "Components" })).toBeVisible();
  await expect(button(page, "Add component")).toHaveCount(0);
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await expect(components).toContainText("Add the first component");
  await button(components, "Add component").click();
  const picker = page.getByRole("dialog", {
    name: "Add component",
    exact: true,
  });
  await button(picker, "Common stock").click();
  await picker.getByRole("button", { name: /Pilot bearing/ }).click();
  const review = page.getByRole("dialog", {
    name: "Add catalog part",
    exact: true,
  });
  await expect(
    review.getByLabel("Part Name (Specific)", { exact: true }),
  ).toHaveValue("Pilot bearing");
  await expect(
    review.getByLabel("Parent subassembly", { exact: true }),
  ).toHaveValue(housing.occurrenceId);
  await button(review, "Add to assembly").click();
  await expect(review).toBeHidden();
  await expect(button(components, "Contains (1)")).toBeVisible();
  await expect(button(components, "Add component")).toBeVisible();
  await page.getByRole("tab", { name: "Part details", exact: true }).click();
  await expect(button(page, "Add component")).toHaveCount(0);
  const items = (await read(directory)).items;
  const bearing = items.find((item) => item.productId === productId);
  expect(bearing.partId).toBeTruthy();
  expect((await read(groups)).commonStock).toEqual([bearing.partId]);
  expect(bearing.uses[0].parentId).toBe(housing.occurrenceId);
  expect(new URL(page.url()).searchParams.get("partId")).toBe(housing.partId);
});
