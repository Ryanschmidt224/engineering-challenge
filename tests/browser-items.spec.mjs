import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const library = "/api/project-engine/library";
const projects = "/api/project-engine/projects";

async function fixture({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => {
    const response = await context.request.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return {
    read,
    async project(name) {
      const id = crypto.randomUUID();
      const response = await context.request.post(projects + "/" + id, {
        headers: { origin },
        data: {
          name,
          operationId: crypto.randomUUID(),
          expectedRevision: null,
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return id;
    },
  };
}

async function draft(page, name) {
  await button(page, "New item").click();
  const editor = page.getByRole("dialog", { name: "New item" });
  await editor.getByLabel("Part Name (Specific)").fill(name);
  return editor;
}

test("An item can start outside any project and show its exact project placement", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project } = await fixture({ request, context, baseURL });
  await page.goto("/project.html");
  const items = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Items", exact: true });
  await items.click();
  await expect(items).toHaveAttribute("aria-current", "page");
  const editor = await draft(page, "Steel drive pin");
  await editor.getByLabel("Part Name (Generic)").fill("Fastener");
  await button(editor, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?project=.*&item=.*&occurrence=/);
  const [item] = (await read(library)).items;
  expect(item).toMatchObject({
    standalone: true,
    uses: [],
    name: "Steel drive pin",
  });
  expect(new URL(page.url()).searchParams.get("item")).toBe(item.itemId);
  expect((await read(projects)).projects).toHaveLength(0);

  const id = await project("Lift arm");
  await project("Deck");
  await items.click();
  const usage = page.getByRole("combobox", { name: "Project", exact: true });
  await usage.selectOption("unused");
  const title = page.getByRole("link", {
    name: "Steel drive pin",
    exact: true,
  });
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await button(page, "Add to project").click();
  const placement = page.getByRole("dialog", { name: "Add to project" });
  await placement.getByLabel("Project", { exact: true }).selectOption(id);
  await placement.getByLabel("Quantity").fill("3");
  await placement.getByLabel("Unit").fill("ea");
  await button(placement, "Add to project").click();
  await expect(page).toHaveURL((url) => url.searchParams.get("project") === id);
  const [placed] = (await read(library)).items;
  expect(placed.itemId).toBe(item.itemId);
  expect(placed.uses).toHaveLength(1);
  const [use] = placed.uses;
  expect(use).toMatchObject({ projectId: id, quantity: 3, unit: "ea" });
  const destination = page.url();
  expect(new URL(destination).searchParams.get("occurrence")).toBe(
    use.occurrenceId,
  );
  await items.click();
  await usage.selectOption("unused");
  await expect(page.getByText("No items match this search.")).toBeVisible();
  await usage.selectOption(id);
  const search = page.getByRole("searchbox", { name: "Search items" });
  await search.fill("fastener");
  await expect(title).toBeVisible();
  await search.fill("lift arm");
  await expect(title).toBeVisible();
  await search.fill(item.part_number.toLowerCase());
  await page.getByText("Lift arm", { exact: true }).click();
  const used = page.getByRole("link", { name: /Lift arm/ });
  await expect(
    page.getByRole("cell", { name: "3 ea", exact: true }),
  ).toBeVisible();
  await expect(used).toHaveAttribute(
    "href",
    new URL(destination).pathname + new URL(destination).search,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.goto("/items.html?project=" + id + "&item=" + use.itemId);
  await expect(used).toBeVisible();
  await title.click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("item") === item.itemId,
  );
});

test("Standalone specific-name matches allow cancel, reuse or a separately numbered item", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read } = await fixture({ request, context, baseURL });
  await page.goto("/items.html");
  const first = await draft(page, "Drive pin");
  await first.getByLabel("Auto assign part number").uncheck();
  await first.getByLabel("Part number", { exact: true }).fill("DP-94");
  await button(first, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?project=/);
  const original = page.url();
  await page.goto("/items.html");
  const next = await draft(page, "  DRIVE   pin ");
  const match = page.getByRole("dialog", {
    name: "Specific name already used",
  });
  await button(next, "Create item").click();
  await expect(match).toContainText("DP-94");
  await button(match, "Cancel").click();
  await expect(next.getByLabel("Part Name (Specific)")).toHaveValue(
    "  DRIVE   pin ",
  );
  await button(next, "Create item").click();
  await button(match, "Reuse existing").click();
  await expect(page).toHaveURL(original);
  expect((await read(library)).items).toHaveLength(1);

  await page.goto("/items.html");
  await button(await draft(page, "drive pin"), "Create item").click();
  await button(match, "Create new").click();
  await expect(page).toHaveURL(/project\.html\?project=/);
  const { items } = await read(library);
  expect(items).toHaveLength(2);
  expect(new Set(items.map((item) => item.part_number)).size).toBe(2);
  expect(new Set(items.map((item) => item.itemId)).size).toBe(2);
});

test("the item table sorts all data columns and updates the quantity with the selected project", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, project } = await fixture({ request, context, baseURL });
  const a = await project("Roller Drive"),
    b = await project("Brake");
  async function add(id, path, data) {
    const state = await read(projects + "/" + id + "/state");
    const response = await context.request.post(projects + "/" + id + path, {
      headers: { origin: new URL(baseURL).origin },
      data: {
        ...data,
        operationId: crypto.randomUUID(),
        expectedRevision: state.project.revision,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const part = await add(a, "/items", {
    assignNumber: false,
    details: { name: "Shaft", part_number: "AP2" },
    build: { quantity: 2 },
  });
  await add(a, "/items", {
    assignNumber: false,
    details: { name: "Caliper", part_number: "AP10", is_tool: true },
    build: { quantity: 10 },
  });
  await add(b, "/library-items", {
    sourceProjectId: a,
    sourceItemId: part.itemId,
    sourceOccurrenceId: part.occurrenceId,
    build: { quantity: 3 },
  });
  await add(a, "/items", {
    assignNumber: false,
    details: { name: "Guide", part_number: "AP20", kind: "document" },
  });
  await page.goto("/items.html");
  const table = page.getByRole("table", { name: "Items" });
  const numbers = table.locator("tbody tr td:first-child a");
  const header = (name) =>
    table.getByRole("columnheader", { name, exact: true });
  const order = (label) => header(label).getByRole("button").click();
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await expect(table.getByRole("columnheader")).toHaveText([
    "Item number",
    "Name",
    "Type",
    "Latest rev",
    "Qty",
    "Where used",
  ]);
  await expect(
    table.getByRole("link", { name: /^(Open item|CAD files)$/ }),
  ).toHaveCount(0);
  const shaft = table.getByRole("row").nth(1);
  await expect(shaft.getByRole("cell")).toHaveCount(6);
  await expect(
    button(shaft.getByRole("cell").last(), "Add to project"),
  ).toBeVisible();
  const sourceURL = await shaft
    .getByRole("link", { name: "AP2" })
    .getAttribute("href");
  await expect(shaft.getByRole("link", { name: "Shaft" })).toHaveAttribute(
    "href",
    sourceURL,
  );
  await expect(
    table.getByRole("row").nth(1).getByRole("cell").nth(4),
  ).toHaveText("5");
  await order("Item number");
  await expect(numbers).toHaveText(["AP20", "AP10", "AP2"]);
  await order("Name");
  await expect(numbers).toHaveText(["AP10", "AP20", "AP2"]);
  await order("Type");
  await expect(numbers).toHaveText(["AP20", "AP2", "AP10"]);
  await order("Latest rev");
  await expect(header("Latest rev")).toHaveAttribute("aria-sort", "ascending");
  await order("Where used");
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await order("Qty");
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await order("Qty");
  await expect(numbers).toHaveText(["AP10", "AP2", "AP20"]);
  const usage = page.getByRole("combobox", { name: "Project" });
  await usage.selectOption(a);
  await expect(
    table.getByRole("row").nth(2).getByRole("cell").nth(4),
  ).toHaveText("2");
  await usage.selectOption("multiple");
  await expect(numbers).toHaveText(["AP2"]);
  await page.reload();
  await expect(numbers).toHaveText(["AP2"]);
  await expect(header("Qty")).toHaveAttribute("aria-sort", "descending");
  await expect(usage).toHaveValue("multiple");
});

test("Standalone software can be placed and moved without a quantity or unit", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, project } = await fixture({ request, context, baseURL });
  const id = await project("Electronics");
  await page.goto("/items.html");
  const editor = await draft(page, "Motor driver");
  const type = editor.getByLabel("Item type", { exact: true });
  await type.selectOption({ label: "Software" });
  await expect(editor.getByLabel("Part source", { exact: true })).toBeHidden();
  await button(editor, "Create item").click();
  await expect(
    page.getByRole("heading", { name: "Software files", exact: true }),
  ).toBeVisible();
  const item = (await read(library)).items[0];
  expect(item).toMatchObject({
    kind: "code",
    name: "Motor driver",
    standalone: true,
  });
  await page.goto("/items.html");
  await expect(
    page.getByRole("cell", { name: "Software", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#items-list td").nth(4)).toHaveText("—");
  await button(page, "Add to project").click();
  const dialog = page.getByRole("dialog");
  const noAmount = async () => {
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(/^(Quantity|Unit)$/)).toHaveCount(0);
  };
  await noAmount();
  await button(dialog, "Add to project").click();
  await expect(page).toHaveURL((url) => url.searchParams.get("project") === id);
  const tree = page.getByRole("navigation", { name: "Feature tree" });
  await expect(
    tree.getByRole("img", { name: "Software", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Software details", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".project-build-read")).not.toContainText("pcs");
  await button(tree, "Actions for Motor driver").click();
  await page
    .getByRole("menuitem", { name: "Move placement", exact: true })
    .click();
  await noAmount();
  await button(dialog, "Cancel").click();
  await button(tree, "New part").click();
  await button(dialog, "Use existing item").click();
  await dialog.getByRole("button", { name: /Motor driver/ }).click();
  await noAmount();
  await button(dialog, "Cancel").click();
  await button(dialog, "Cancel").click();
  await button(page, "Open BOM").click();
  await page.getByLabel("Items to show", { exact: true }).selectOption("all");
  await button(page, "Show usage for " + item.part_number).click();
  await expect(page.locator(".project-bom-usage")).not.toContainText("pcs");
  await button(page.locator(".project-bom-usage"), "Edit").click();
  await noAmount();
});
