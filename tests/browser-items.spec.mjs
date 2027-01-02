import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const menuItem = (page, name) =>
  page.getByRole("menuitem", { name, exact: true });
async function openFilters(page) {
  if (!(await page.locator("#items-criteria-panel").isVisible()))
    await page.locator("#items-criteria").click();
}
async function openColumns(page) {
  await page.locator("#items-settings").click();
  await menuItem(page, "Columns").click();
}
async function chooseDestination(page, row, name) {
  await button(row, "Add to").click();
  await menuItem(page, name).click();
}
const library = "/api/project-engine/library";
const projects = "/api/project-engine/projects";
const standalone = /project\.html\?partId=[a-f0-9]{32}&from=parts/;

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
  async function add(id, path, data) {
    const state = await read(projects + "/" + id + "/state");
    const response = await context.request.post(projects + "/" + id + path, {
      headers: { origin },
      data: {
        ...data,
        operationId: crypto.randomUUID(),
        expectedRevision: state.project.revision,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  return {
    read,
    add,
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

// Wait for the refreshed directory as well as the confirmation. The successful
// placement can take the row out of the current filter (for example, unused).
async function savePlacement(page, dialog, projectId) {
  const before = page.url();
  await button(dialog, "Add to assembly").click();
  await expect(dialog).toBeHidden();
  const status = page.locator("#items-success");
  await expect(status).toHaveAttribute("role", "status");
  const link = status.getByRole("link", { name: "Open assembly", exact: true });
  await expect(link).toBeVisible();
  await expect(button(page, "New part")).toBeEnabled();
  await expect(page).toHaveURL(before);
  const destination = new URL(await link.getAttribute("href"), before);
  expect(destination.pathname).toBe("/project.html");
  expect(destination.searchParams.get("project")).toBe(projectId);
  expect(destination.searchParams.get("from")).not.toBe("parts");
  return destination;
}

function expectDestination(destination, use) {
  expect(destination.searchParams.get("item")).toBe(use.itemId);
  expect(destination.searchParams.get("occurrence")).toBe(use.occurrenceId);
}

async function draft(page, name) {
  await button(page, "New part").click();
  const editor = page.getByRole("dialog", { name: "New part" });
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
    .getByRole("navigation", { name: "Pinned pages" })
    .getByRole("link", { name: "Parts", exact: true });
  await items.click();
  await expect(items).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Parts", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Parts & Inventory", exact: true })
      .getByRole("link", { name: "Parts", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("link", { name: "New Workshop product" }),
  ).toHaveCount(0);
  const editor = await draft(page, "Steel drive pin");
  await expect(editor.getByLabel("Include in catalog")).not.toBeChecked();
  await expect(editor.getByLabel("Catalog family")).toBeHidden();
  await editor.getByLabel("Part Name (Generic)").fill("Fastener");
  await button(editor, "Create part").click();
  await expect(page).toHaveURL(standalone);
  await expect(items).toHaveAttribute("aria-current", "page");
  const [item] = (await read(library)).items;
  expect(item).toMatchObject({
    standalone: true,
    uses: [],
    name: "Steel drive pin",
  });
  expect(new URL(page.url()).searchParams.get("partId")).toBe(item.partId);
  expect((await read(projects)).projects).toHaveLength(0);

  const id = await project("Lift arm");
  await project("Deck");
  await items.click();
  await openFilters(page);
  const usage = page.getByRole("combobox", { name: "Assembly", exact: true });
  await usage.selectOption("unused");
  const title = page.getByRole("link", {
    name: "Steel drive pin",
    exact: true,
  });
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await chooseDestination(
    page,
    page.locator("#items-list tr"),
    "Add to assembly",
  );
  const placement = page.getByRole("dialog", { name: "Add to assembly" });
  await placement.getByLabel("Assembly", { exact: true }).selectOption(id);
  await placement.getByLabel("Quantity").fill("3");
  await placement.getByLabel("Unit").fill("ea");
  const destination = await savePlacement(page, placement, id);
  await openFilters(page);
  await expect(usage).toHaveValue("unused");
  const [placed] = (await read(library)).items;
  expect(placed.itemId).toBe(item.itemId);
  expect(placed.uses).toHaveLength(1);
  const [use] = placed.uses;
  expect(use).toMatchObject({ projectId: id, quantity: 3, unit: "ea" });
  expectDestination(destination, use);
  await expect(page.getByText("No parts match this search.")).toBeVisible();
  await usage.selectOption(id);
  const search = page.getByRole("searchbox", { name: "Search parts" });
  await search.fill("fastener");
  await expect(title).toBeVisible();
  await search.fill("lift arm");
  await expect(title).toBeVisible();
  await search.fill(item.part_number.toLowerCase());
  await page.locator("#items-list summary").click();
  const used = page
    .locator("#items-list")
    .getByRole("link", { name: /Lift arm/ });
  await expect(page.locator("#items-list td[data-field=qty]")).toHaveText("—");
  await expect(page.locator(".item-location")).toContainText("Requires 3 ea");
  await expect(used).toHaveAttribute(
    "href",
    destination.pathname + destination.search,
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
    (url) => url.searchParams.get("partId") === item.partId,
  );
});

test("Parts opens a shared definition independently, while Where used opens each placement", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const source = await project("Robot"),
    other = await project("Launcher");
  const part = await add(source, "/items", {
    assignNumber: false,
    details: {
      name: "Torso",
      part_number: "NR108",
      fields: { name_linked: false },
    },
    build: { quantity: 2 },
  });
  const unrelated = await add(source, "/items", { details: { name: "Cover" } });
  for (const [item, title] of [
    [part, "Torso note"],
    [unrelated, "Cover note"],
  ])
    await add(source, "/items/" + item.itemId + "/records", {
      record: { type: "note", title, fields: { text: "Inspection" } },
    });
  await add(other, "/library-items", {
    sourceProjectId: source,
    sourceItemId: part.itemId,
    sourceOccurrenceId: part.occurrenceId,
    build: { quantity: 5 },
  });
  const original = async (id) => read(projects + "/" + id + "/state");
  const before = await original(source),
    pinned = await original(other);
  const definition = before.libraryItems.find(
    (row) => row.itemId === part.itemId,
  );
  expect(definition.partId).toMatch(/^[a-f0-9]{32}$/);
  const directory = "/items.html?q=NR108&usage=multiple&sort=name&dir=desc";
  await page.goto(directory);
  const row = page.locator("#items-list tr");
  const number = row.getByRole("link", { name: "NR108", exact: true });
  const name = row.getByRole("link", { name: "Torso", exact: true });
  await expect(name).toHaveAttribute("href", await number.getAttribute("href"));
  await number.click();
  const parts = page
    .getByRole("navigation", { name: "Pinned pages" })
    .getByRole("link", { name: "Parts", exact: true });
  const checkDefinition = async () => {
    const params = new URL(page.url()).searchParams;
    expect(params.get("partId")).toBe(definition.partId);
    for (const key of ["project", "item", "occurrence"])
      expect(params.has(key)).toBe(false);
    await expect(page.locator(".project-part-overview")).toContainText("NR108");
    await expect(page.locator(".project-part-overview")).not.toContainText(
      "Robot",
    );
    await expect(parts).toHaveAttribute("aria-current", "page");
    await expect(
      page.locator(
        ".project-tree, .project-navigation, .project-build-controls",
      ),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Where used" })).toBeVisible();
  };
  await checkDefinition();
  await page.reload();
  await checkDefinition();
  await page.getByRole("tab", { name: "Part details", exact: true }).click();
  await button(page, "Edit part").click();
  const edit = page.getByRole("dialog", { name: "Edit part" });
  await expect(edit.getByLabel("Quantity", { exact: true })).toHaveCount(0);
  await expect(edit.getByLabel("Status", { exact: true })).toHaveCount(0);
  await edit.getByLabel("Description", { exact: true }).fill("Updated fit");
  await button(edit, "Save").click();
  await expect(edit).toBeHidden();
  await checkDefinition();
  const saved = await original(source);
  expect(
    saved.items.find((item) => item.id === part.itemId).fields.description,
  ).toBe("Updated fit");
  expect(saved.occurrences).toEqual(before.occurrences);
  expect((await original(other)).project.revision).toBe(
    pinned.project.revision,
  );

  await page.getByRole("tab", { name: "Revisions & history" }).click();
  await page.locator('[data-section="item-history"] > summary').click();
  await button(page, "View all history").click();
  const history = page.locator(".project-history-list");
  await expect(history).toContainText("Torso note");
  expect(new URL(page.url()).searchParams.get("partId")).toBe(
    definition.partId,
  );
  await expect(history).not.toContainText("Cover note");
  await button(page, "Clear Filters").click();
  await expect(history).toContainText("Torso note");
  await expect(history).not.toContainText("Cover note");
  await button(page, "Back to part").click();
  await checkDefinition();
  await page.getByRole("link", { name: "All parts", exact: true }).click();
  await expect(page).toHaveURL(directory);
  await name.click();
  await checkDefinition();
  await page.getByRole("link", { name: "Where used" }).click();
  await expect(page).toHaveURL("/items.html?partId=" + definition.partId);
  const locations = row.locator(".item-location");
  await expect(locations).toHaveCount(2);
  for (const [label, id, quantity] of [
    ["Robot", source, "2"],
    ["Launcher", other, "5"],
  ]) {
    await locations.getByRole("link", { name: new RegExp(label) }).click();
    await expect(page.locator(".project-tree")).toBeVisible();
    await expect(
      page
        .locator(".project-build-controls")
        .getByLabel("Quantity", { exact: true }),
    ).toHaveValue(quantity);
    expect(new URL(page.url()).searchParams.get("project")).toBe(id);
    await page.goBack();
  }
});

test("A saved part URL still opens its assembly after archiving the project and ignores stale coordinates", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const source = await project("Original project");
  const assembly = await add(source, "/items", {
    details: { name: "Pump assembly", is_assembly: true },
  });
  const other = await project("Unrelated build");
  const wrong = await add(other, "/items", { details: { name: "Adapter" } });
  const { partId } = (await read(library)).items.find(
    (item) => item.itemId === assembly.itemId,
  );
  const direct = "/project.html?partId=" + partId;
  const stale = new URLSearchParams({
    project: other,
    item: wrong.itemId,
    occurrence: wrong.occurrenceId,
  });
  await add(source, "/archive", { archived: true });
  for (const route of [
    direct,
    direct + "&" + stale,
    "/project.html?project=" +
      source +
      "&item=" +
      assembly.itemId +
      "&from=parts",
  ]) {
    await page.goto(route);
    await expect(page.locator(".project-part-overview")).toContainText(
      "Pump assembly",
    );
    await expect(
      page.locator(
        ".project-tree, .project-build-controls, [data-section=summary-assembly]",
      ),
    ).toHaveCount(0);
    await expect(page).toHaveURL(direct + "&from=parts");
  }
  await page.getByRole("tab", { name: "Part details", exact: true }).click();
  await button(page, "Edit part").click();
  const edit = page.getByRole("dialog", { name: "Edit part" });
  await edit.getByLabel("Description", { exact: true }).fill("New seal");
  await button(edit, "Save").click();
  await expect(edit).toBeHidden();
  const saved = await read(projects + "/" + source + "/state");
  expect(
    saved.items.find((row) => row.id === assembly.itemId).fields.description,
  ).toBe("New seal");
  for (const bad of ["invalid", "f".repeat(32)]) {
    await page.goto("/project.html?partId=" + bad + "&" + stale);
    await expect(
      page.getByText("This part could not be loaded."),
    ).toBeVisible();
    await expect(
      page.locator(".project-tree, .project-part-overview"),
    ).toHaveCount(0);
  }
});

test("a removed placement stays read-only while its shared original remains editable", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const source = await project("Original");
  const other = await project("Test rig");
  const part = await add(source, "/items", {
    details: { name: "Drive collar" },
    build: { quantity: 2 },
  });
  await add(other, "/library-items", {
    sourceProjectId: source,
    sourceItemId: part.itemId,
    sourceOccurrenceId: part.occurrenceId,
    build: { quantity: 6 },
  });
  const { partId } = (await read(library)).items.find(
    (row) => row.itemId === part.itemId,
  );
  const saved = await read(projects + "/" + other + "/state");
  await add(source, "/occurrences/" + part.occurrenceId + "/archive", {});
  const current = () => read(projects + "/" + source + "/state");
  const before = await current();
  const placement =
    "/project.html?" +
    new URLSearchParams({
      project: source,
      item: part.itemId,
      occurrence: part.occurrenceId,
    });
  await page.goto(placement);
  await expect(page.locator(".project-part-overview")).toContainText(
    "Archived placement",
  );
  await expect(button(page, "Edit part")).toHaveCount(0);
  await page.goto("/project.html?partId=" + partId);
  await page.getByRole("tab", { name: "Part details", exact: true }).click();
  await button(page, "Edit part").click();
  const edit = page.getByRole("dialog", { name: "Edit part" });
  await edit.getByLabel("Description", { exact: true }).fill("Chamfer added");
  await button(edit, "Save").click();
  await expect(edit).toBeHidden();
  const after = await current();
  expect(after.items[0].fields.description).toBe("Chamfer added");
  expect(after.occurrences).toEqual(before.occurrences);
  const pinned = await read(projects + "/" + other + "/state");
  expect(pinned.items).toEqual(saved.items);
  expect(pinned.occurrences).toEqual(saved.occurrences);
});

test("An existing quantity or a new placement applies only to the chosen subassembly", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const drive = await project("Drive"),
    brake = await project("Brake");
  const assembly = (id, name, parentId = null, quantity = 1) =>
    add(id, "/items", {
      details: { name, is_assembly: true },
      parentId,
      build: { quantity },
    });
  const carrier = await assembly(drive, "Carrier");
  const nested = await assembly(
    drive,
    "Clamping head",
    carrier.occurrenceId,
    4,
  );
  const other = await assembly(brake, "Housing");
  const pin = await add(brake, "/items", {
    details: { name: "Socket pin" },
    build: { quantity: 8 },
  });
  const uses = async () =>
    (await read(library)).items.find((item) => item.itemId === pin.itemId).uses;
  const url = "/items.html?q=socket&type=Part&sort=name&dir=desc";
  await page.goto(url);
  const row = page.locator("#items-list tr");
  const dialog = page.getByRole("dialog", { name: "Add to assembly" });
  const control = (name) => dialog.getByLabel(name, { exact: true });
  const projectSelect = control("Assembly"),
    parent = control("Parent subassembly"),
    action = control("Action");
  const open = async () => {
    await chooseDestination(page, row, "Add to assembly");
    await projectSelect.selectOption(drive);
    await parent.selectOption(nested.occurrenceId);
  };

  // Project selection must discard a stale parent, including previously rendered matches.
  await open();
  await expect(parent.locator("option:checked")).toContainText("Clamping head");
  await projectSelect.selectOption(brake);
  await expect(parent).toHaveValue("");
  await expect(parent.locator("option")).toHaveCount(2);
  await expect(action).toHaveValue("");
  await parent.selectOption(other.occurrenceId);
  await expect(action).toBeHidden();
  await projectSelect.selectOption(drive);
  await expect(parent).toHaveValue("");
  await parent.selectOption(nested.occurrenceId);
  await expect(action).toBeHidden();
  await control("Quantity").fill("2");
  const first = await savePlacement(page, dialog, drive);
  await expect(row).toContainText("Drive");
  const original = (await uses()).find((use) => use.projectId === drive);
  expect(original).toMatchObject({
    parentId: nested.occurrenceId,
    quantity: 2,
    effectiveQuantity: 8,
  });
  expectDestination(first, original);

  // Changing parents or cancelling a draft must leave the existing amount untouched.
  await open();
  await expect(action).toHaveValue("");
  await action.selectOption({ label: "Increase quantity" });
  await control("Increase by").fill("1");
  await expect(dialog).toContainText("3 pcs");
  await parent.selectOption(carrier.occurrenceId);
  await expect(action).toBeHidden();
  await expect(control("Increase by")).toBeHidden();
  await parent.selectOption(nested.occurrenceId);
  await expect(action).toHaveValue("");
  await action.selectOption({ label: "Increase quantity" });
  await button(dialog, "Cancel").click();
  expect((await uses()).find((use) => use.projectId === drive)).toEqual(
    original,
  );

  await open();
  await action.selectOption({ label: "Increase quantity" });
  await control("Increase by").fill("1");
  const increased = await savePlacement(page, dialog, drive);
  expectDestination(increased, original);
  const after = await uses();
  expect(after).toHaveLength(2);
  expect(after.find((use) => use.projectId === drive)).toMatchObject({
    ...original,
    quantity: 3,
    effectiveQuantity: 12,
  });
  expect(after.find((use) => use.projectId === brake)).toMatchObject({
    quantity: 8,
    parentId: null,
  });

  await open();
  await action.selectOption({ label: "Add another placement" });
  await control("Quantity").fill("5");
  await control("Unit").fill("ea");
  const added = await savePlacement(page, dialog, drive);
  const second = (await uses()).find(
    (use) =>
      use.projectId === drive && use.occurrenceId !== original.occurrenceId,
  );
  expect(second).toMatchObject({
    itemId: original.itemId,
    parentId: nested.occurrenceId,
    unit: "ea",
    quantity: 5,
    effectiveQuantity: 20,
  });
  expectDestination(added, second);

  // Multiple placements must not be silently combined or switched between units.
  await open();
  await action.selectOption({ label: "Increase quantity" });
  await expect(control("Placement")).toHaveValue("");
  await control("Placement").selectOption(second.occurrenceId);
  await control("Increase by").fill("2");
  await expect(dialog).toContainText("7 ea");
  const final = await savePlacement(page, dialog, drive);
  expectDestination(final, second);
  const current = await uses();
  expect(current).toHaveLength(3);
  expect(
    current.find((use) => use.occurrenceId === second.occurrenceId),
  ).toMatchObject({ ...second, quantity: 7, effectiveQuantity: 28 });
  expect(
    current.find((use) => use.occurrenceId === original.occurrenceId),
  ).toMatchObject({ quantity: 3, unit: "pcs" });
  await expect(page).toHaveURL(url);
  await expect(row.locator("td[data-field=qty]")).toHaveText("—");
});

test("The row Add to menu supports keyboard choice and cancellation before listing a tool", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { project, read } = await fixture({ request, context, baseURL });
  await project("Fixture build");
  await page.goto("/items.html");
  const editor = await draft(page, "Shop caliper");
  await editor.getByLabel("Type", { exact: true }).selectOption("tool");
  await button(editor, "Create tool").click();
  await expect(page).toHaveURL(standalone);
  await page.goto("/items.html");
  const row = page.getByRole("row").filter({ hasText: "Shop caliper" });
  const add = button(row, "Add to");
  await expect(add).toHaveAttribute("aria-haspopup", "menu");
  await expect(row.getByRole("button")).toHaveCount(1);
  await add.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Add to assembly",
    "Add to catalog",
    "Organize",
  ]);
  await expect(menuItem(page, "Add to assembly")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "Add to catalog")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(add).toBeFocused();
  await add.click();
  await page.getByRole("searchbox", { name: "Search parts" }).click();
  await expect(menu).toBeHidden();

  const listing = page.getByRole("dialog", { name: "Catalog listing" });
  await chooseDestination(page, row, "Add to catalog");
  await expect(listing.getByLabel("Include in catalog")).toBeChecked();
  await listing.getByLabel("Catalog family").selectOption("f-calipers");
  await button(listing, "Cancel").click();
  await expect(listing).toBeHidden();
  await expect(add).toBeFocused();
  expect((await read("/api/workshop")).products).toHaveLength(0);
  await chooseDestination(page, row, "Add to catalog");
  await listing.getByLabel("Catalog family").selectOption("f-calipers");
  await button(listing, "Save").click();
  await expect(
    row.getByRole("link", { name: "Catalog", exact: true }),
  ).toBeVisible();
  await add.click();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Add to assembly",
    "Edit catalog listing",
    "Organize",
  ]);
  const { items } = await read(library);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    workshopListed: true,
    uses: [],
    is_tool: true,
  });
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
  await button(first, "Create part").click();
  await expect(page).toHaveURL(standalone);
  const original = page.url();
  await page.goto("/items.html");
  const next = await draft(page, "  DRIVE   pin ");
  const match = page.getByRole("dialog", {
    name: "Specific name already used",
  });
  await button(next, "Create part").click();
  await expect(match).toContainText("DP-94");
  await button(match, "Cancel").click();
  await expect(next.getByLabel("Part Name (Specific)")).toHaveValue(
    "  DRIVE   pin ",
  );
  await button(next, "Create part").click();
  await button(match, "Reuse existing").click();
  await expect(page).toHaveURL(original);
  expect((await read(library)).items).toHaveLength(1);

  await page.goto("/items.html");
  await button(await draft(page, "drive pin"), "Create part").click();
  await button(match, "Create new").click();
  await expect(page).toHaveURL(standalone);
  const { items } = await read(library);
  expect(items).toHaveLength(2);
  expect(new Set(items.map((item) => item.part_number)).size).toBe(2);
  expect(new Set(items.map((item) => item.itemId)).size).toBe(2);
});

test("Items sorts by inventory on hand and keeps project requirements in Where used", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const a = await project("Roller Drive"),
    b = await project("Brake");
  const part = await add(a, "/items", {
    assignNumber: false,
    details: { name: "Shaft", part_number: "AP2" },
    build: { quantity: 2 },
  });
  const tool = await add(a, "/items", {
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
  for (const [itemId, name, initialQuantity] of [
    [part.itemId, "Shaft", 12],
    [tool.itemId, "Caliper", 2],
  ]) {
    const response = await context.request.post("/api/inventory", {
      headers: { origin: new URL(baseURL).origin },
      data: {
        action: "saveItem",
        expectedRevision: (await read("/api/inventory")).revision,
        operationId: crypto.randomUUID(),
        item: { name, projectId: a, itemId, unit: "pcs", initialQuantity },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  const ledger = await read("/api/inventory");
  const orderReceipt = await context.request.post("/api/inventory", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      action: "recordCustomerOrder",
      expectedRevision: ledger.revision,
      operationId: crypto.randomUUID(),
      source: "customer",
      name: "Sample customer",
      stockId: ledger.items.find((i) => i.itemId === part.itemId).id,
      reference: "Order A",
      quantity: 5,
    },
  });
  expect(orderReceipt.ok(), await orderReceipt.text()).toBe(true);
  await page.goto("/items.html");
  const table = page.getByRole("table", { name: "Parts" });
  const numbers = table.locator("tbody tr td:first-child a");
  const header = (name) =>
    table.getByRole("columnheader", { name, exact: true });
  const order = (label) => header(label).getByRole("button").click();
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await openFilters(page);
  const type = page.getByRole("combobox", { name: "Type" });
  await type.selectOption("Tool");
  await expect(numbers).toHaveText(["AP10"]);
  await type.selectOption("");
  await expect(page.getByText("Qty shows inventory on hand")).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveText([
    "Part number",
    "Name",
    "Engineering owner",
    "Manufacturing owner",
    "Type",
    "Latest rev",
    "Qty",
    "Available",
    "Where used",
  ]);
  await expect(
    table.getByRole("link", { name: /^(Open item|CAD files)$/ }),
  ).toHaveCount(0);
  const shaft = table.getByRole("row").nth(1);
  await expect(shaft.getByRole("cell")).toHaveCount(9);
  await expect(button(shaft.getByRole("cell").last(), "Add to")).toBeVisible();
  await expect(shaft.getByRole("button")).toHaveCount(1);
  await expect(button(table.getByRole("row").nth(3), "Add to")).toBeVisible();
  const sourceURL = await shaft
    .getByRole("link", { name: "AP2" })
    .getAttribute("href");
  await expect(shaft.getByRole("link", { name: "Shaft" })).toHaveAttribute(
    "href",
    sourceURL,
  );
  const quantities = table.locator("tbody td[data-field=qty]");
  await expect(quantities).toHaveText(["12", "2", "—"]);
  await expect(table.locator("tbody td[data-field=available]")).toHaveText([
    "7",
    "2",
    "—",
  ]);
  await expect(header("Qty").getByRole("button")).toHaveAttribute(
    "title",
    "Quantity on hand in inventory",
  );
  await shaft.locator("summary").click();
  await expect(
    shaft.locator(".item-location").filter({ hasText: "Roller Drive" }),
  ).toContainText("Requires 2 pcs");
  await expect(
    shaft.locator(".item-location").filter({ hasText: "Brake" }),
  ).toContainText("Requires 3 pcs");
  await order("Part number");
  await expect(numbers).toHaveText(["AP20", "AP10", "AP2"]);
  await order("Name");
  await expect(numbers).toHaveText(["AP10", "AP20", "AP2"]);
  await order("Type");
  await expect(numbers).toHaveText(["AP2", "AP20", "AP10"]);
  await order("Latest rev");
  await expect(header("Latest rev")).toHaveAttribute("aria-sort", "ascending");
  await order("Where used");
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await order("Qty");
  await expect(numbers).toHaveText(["AP10", "AP2", "AP20"]);
  await order("Qty");
  await expect(numbers).toHaveText(["AP2", "AP10", "AP20"]);
  await openFilters(page);
  const usage = page.getByRole("combobox", { name: "Assembly" });
  await usage.selectOption(a);
  await expect(quantities).toHaveText(["12", "2", "—"]);
  await usage.selectOption(b);
  await expect(quantities).toHaveText(["12"]);
  await usage.selectOption("multiple");
  await expect(numbers).toHaveText(["AP2"]);
  await page.reload();
  await expect(numbers).toHaveText(["AP2"]);
  await expect(header("Qty")).toHaveAttribute("aria-sort", "descending");
  await openFilters(page);
  await expect(usage).toHaveValue("multiple");
  await expect(quantities).toHaveText(["12"]);

  // The inventory visibility setting applies even to saved Qty sort URLs.
  const path = "/api/project-engine/settings";
  const settings = await read(path);
  const hide = await context.request.patch(path, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      expectedRevision: settings.revision,
      value: { ...settings, showInventory: false },
    },
  });
  expect(hide.ok(), await hide.text()).toBe(true);
  await page.reload();
  await expect(numbers).toHaveText(["AP2"]);
  await expect(header("Qty")).toHaveCount(0);
  await expect(page.getByText("Qty shows inventory on hand")).toBeHidden();
  await expect(header("Part number")).toHaveAttribute("aria-sort", "ascending");
  await expect(shaft.getByRole("cell")).toHaveCount(7);
  await shaft.locator("summary").click();
  await expect(shaft).toContainText("Requires 2 pcs");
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
  const type = editor.getByLabel("Type", { exact: true });
  await type.selectOption({ label: "Tool" });
  await editor.getByLabel("Include in catalog").check();
  await expect(editor.getByLabel("Catalog family")).toBeVisible();
  for (const label of ["Document", "Software"]) {
    await type.selectOption({ label });
    await expect(editor.getByLabel("Include in catalog")).toBeHidden();
    await expect(editor.getByLabel("Catalog family")).toBeHidden();
  }
  await expect(editor.getByLabel("Part source", { exact: true })).toBeHidden();
  await button(editor, "Create software").click();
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
  await expect(page.locator("#items-list td[data-field=qty]")).toHaveText("—");
  await chooseDestination(
    page,
    page.locator("#items-list tr"),
    "Add to assembly",
  );
  const dialog = page.getByRole("dialog");
  const noAmount = async () => {
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(/^(Quantity|Unit)$/)).toHaveCount(0);
  };
  await noAmount();
  const destination = await savePlacement(page, dialog, id);
  await page
    .locator("#items-success")
    .getByRole("link", { name: "Open assembly", exact: true })
    .click();
  await expect(page).toHaveURL(destination.href);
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
  await button(dialog, "Use existing part").click();
  await dialog.getByRole("button", { name: /Motor driver/ }).click();
  await noAmount();
  await button(dialog, "Cancel").click();
  await button(dialog, "Cancel").click();
  await button(page, "Open BOM").click();
  await page.getByLabel("Parts to show", { exact: true }).selectOption("all");
  await button(page, "Show usage for " + item.part_number).click();
  await expect(page.locator(".project-bom-usage")).not.toContainText("pcs");
  await button(page.locator(".project-bom-usage"), "Edit").click();
  await noAmount();
});

async function workshopBearing(context, baseURL) {
  const post = async (path, data) => {
    const response = await context.request.post(path, {
      headers: { origin: new URL(baseURL).origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const familyId = crypto.randomUUID(),
    productId = crypto.randomUUID();
  await post("/api/workshop", {
    entity: "family",
    expectedRevision: null,
    record: { id: familyId, name: "Bearings", kind: "part", fields: [] },
  });
  await post("/api/workshop", {
    entity: "product",
    expectedRevision: null,
    expectedFamilyRevision: 1,
    record: {
      id: productId,
      family_id: familyId,
      name: "Axial bearing",
      manufacturer: "Acme",
      mpn: "AB-23",
      supplier_links: [],
      field_values: {},
    },
  });
  return { familyId, productId, post };
}

test("Manufacturing ownership can be assigned and transferred before a Workshop product has a company part number", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project } = await fixture({ request, context, baseURL });
  const { productId } = await workshopBearing(context, baseURL);
  const product = async () =>
    (await read(library)).items.find((item) => item.productId === productId);
  const listing = await product();
  expect(listing.partId).toBeFalsy();
  const { people } = await read("/api/team");
  const wes = people.find((person) => person.name === "Wes").id;
  const wyatt = people.find((person) => person.name === "Wyatt").id;
  await page.goto("/items.html");
  const row = page
    .locator("#items-list tr")
    .filter({ hasText: "Axial bearing" });
  const engineering = row.getByRole("combobox", { name: /Engineering owner/ });
  const manufacturing = row.getByRole("combobox", {
    name: /Manufacturing owner/,
  });
  await expect(manufacturing).toHaveValue("");
  await expect(engineering).toHaveValue("");
  const choices = (select) =>
    select
      .locator("option:enabled")
      .evaluateAll((options) => options.map((p) => p.value));
  expect(await choices(manufacturing)).toEqual(await choices(engineering));
  async function assign(personId, transfer = false) {
    const receipt = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/inventory") && r.request().method() === "POST",
    );
    await manufacturing.selectOption(personId);
    if (transfer) await button(page, "Transfer").click();
    const result = await receipt;
    expect(result.ok(), await result.text()).toBe(true);
    await expect(page.locator(".items-panel")).not.toHaveAttribute("inert");
    await expect(manufacturing).toHaveValue(personId);
    return result.request().postDataJSON();
  }
  const first = await assign(wes);
  expect(first).toMatchObject({
    action: "setManufacturingOwner",
    productId,
    expectedProductRevision: listing.expectedProductRevision,
    personId: wes,
  });
  expect(first).not.toHaveProperty("partId");
  await page.reload();
  await expect(manufacturing).toHaveValue(wes);
  await manufacturing.selectOption(wyatt);
  await expect(page.locator("#items-success")).toContainText(
    "from Wes to Wyatt",
  );
  await button(page, "Cancel").click();
  await expect(manufacturing).toHaveValue(wes);
  await assign(wyatt, true);
  const assigned = (await read("/api/inventory")).manufacturingOwners.filter(
    (m) => m.productId === productId,
  );
  expect(assigned).toHaveLength(1);
  expect(assigned[0].personId).toBe(wyatt);
  expect(assigned[0]).not.toHaveProperty("partId");
  expect((await product()).partId).toBeFalsy();
  const id = await project("Roller Drive");
  await page.reload();
  await expect(manufacturing).toHaveValue(wyatt);
  await expect(engineering).toHaveValue("");
  await engineering.selectOption(wes);
  await expect(page.locator(".items-panel")).not.toHaveAttribute("inert");
  await expect(engineering).toHaveValue(wes);
  await chooseDestination(page, row, "Add to assembly");
  await savePlacement(
    page,
    page.getByRole("dialog", { name: "Add to assembly" }),
    id,
  );
  const { partId } = await product();
  expect(partId).toBeTruthy();
  await expect(manufacturing).toHaveValue(wyatt);
  await expect(engineering).toHaveValue(wes);
  const next = await assign(wes, true);
  expect(next.partId).toBe(partId);
  expect(next).not.toHaveProperty("productId");
  await page.reload();
  await expect(manufacturing).toHaveValue(wes);
  await expect(engineering).toHaveValue(wes);
  await engineering.selectOption(wyatt);
  await button(page, "Transfer").click();
  await expect(page.locator(".items-panel")).not.toHaveAttribute("inert");
  await page.reload();
  await expect(engineering).toHaveValue(wyatt);
  await expect(manufacturing).toHaveValue(wes);
});

test("Workshop stock has one directory row before and after project placement", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const { familyId, productId, post } = await workshopBearing(context, baseURL);
  await post("/api/inventory", {
    action: "saveItem",
    expectedRevision: (await read("/api/inventory")).revision,
    operationId: crypto.randomUUID(),
    item: { name: "Axial bearing", productId, unit: "pcs", initialQuantity: 7 },
  });
  const workshop =
    "/workshop.html?family=" + familyId + "&product=" + productId;
  const rows = page
    .locator("#items-list tr")
    .filter({ hasText: "Axial bearing" });
  const title = rows.getByRole("link", { name: "Axial bearing", exact: true });
  const qty = rows.locator("td[data-field=qty]");
  await page.goto("/items.html");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("No assembly");
  await expect(rows).toContainText("MPN AB-23");
  await expect(qty).toHaveText("7");
  await expect(title).toHaveAttribute("href", workshop);
  await title.click();
  await expect(
    button(page.locator("#workshop-detail"), "Edit product"),
  ).toBeVisible();

  const all = page
    .getByRole("navigation", { name: "Parts & Inventory", exact: true })
    .getByRole("link", { name: "Parts", exact: true });
  await all.click();
  await button(await draft(page, "Axial bearing"), "Create part").click();
  const warning = page.getByRole("dialog", {
    name: "Specific name already used",
  });
  await expect(warning).toContainText(
    "Catalog · Axial bearing · Acme · MPN AB-23",
  );
  await button(warning, "Reuse existing").click();
  await expect(
    button(page.locator("#workshop-detail"), "Edit product"),
  ).toBeVisible();
  // Legacy catalog products have no assigned number or project id.
  await page.goto("/items.html?membership=" + productId);
  const edit = page.getByRole("dialog", { name: "Catalog listing" });
  await edit.getByLabel("Include in catalog").uncheck();
  await button(edit, "Save").click();
  await expect(rows).toContainText("Not in catalog");
  await expect(qty).toHaveText("7");
  await expect(title).toHaveAttribute("href", workshop);
  await button(rows, "Add to").click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Add to catalog",
    "Organize",
  ]);
  await menuItem(page, "Add to catalog").click();
  await expect(edit.getByLabel("Include in catalog")).toBeChecked();
  await button(edit, "Save").click();
  await expect(rows).not.toContainText("Not in catalog");
  const id = await project("Roller Drive");
  const housing = await add(id, "/items", {
    details: { name: "Spindle housing", is_assembly: true },
    build: { quantity: 3 },
  });
  await page.reload();
  await chooseDestination(page, rows, "Add to assembly");
  const placement = page.getByRole("dialog", { name: "Add to assembly" });
  await expect(placement).toContainText("Assigns a new part number");
  await placement
    .getByLabel("Parent subassembly", { exact: true })
    .selectOption(housing.occurrenceId);
  await placement.getByLabel("Quantity").fill("2");
  const destination = await savePlacement(page, placement, id);
  const products = async () =>
    (await read(library)).items.filter((item) => item.productId === productId);
  const [placed] = await products();
  expect(placed.uses).toHaveLength(1);
  expect(placed.uses[0]).toMatchObject({
    parentId: housing.occurrenceId,
    quantity: 2,
    effectiveQuantity: 6,
  });
  expectDestination(destination, placed.uses[0]);
  expect(placed.part_number).not.toBe("AB-23");
  const second = await project("Idler");

  await page.goto("/items.html");
  await openFilters(page);
  await page
    .getByRole("combobox", { name: "Assembly" })
    .selectOption("workshop");
  await page
    .getByRole("searchbox", { name: "Search parts" })
    .fill("Acme AB-23");
  await expect(rows).toHaveCount(1);
  await expect(title).toHaveAttribute("href", standalone);
  await expect(
    rows.getByRole("link", { name: "Catalog", exact: true }),
  ).toHaveAttribute("href", workshop);
  await expect(rows.getByRole("cell").first()).toHaveText(placed.part_number);
  await expect(qty).toHaveText("7");
  await rows.locator("summary").click();
  await expect(rows.locator(".item-location")).toContainText(
    "Requires 6 pcs (2 per parent)",
  );
  // Subsequent placements use the numbered item, not another catalog import.
  await chooseDestination(page, rows, "Add to assembly");
  await placement.getByLabel("Assembly", { exact: true }).selectOption(second);
  await expect(
    placement.getByLabel("Parent subassembly", { exact: true }),
  ).toBeHidden();
  const next = await savePlacement(page, placement, second);
  const current = await products();
  expect(current).toHaveLength(1);
  expect(current[0].itemId).toBe(placed.itemId);
  expect(current[0].uses).toHaveLength(2);
  expectDestination(
    next,
    current[0].uses.find((use) => use.projectId === second),
  );
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Idler");
  await expect(
    page.getByRole("searchbox", { name: "Search parts" }),
  ).toHaveValue("Acme AB-23");
  await expect(qty).toHaveText("7");
  await page.goto("/inventory.html#stock");
  await expect(page.locator("#stock")).toContainText("7 pcs");
});

test("Family setup and refresh keep the New part draft and explicit type", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  await fixture({ request, context, baseURL });
  await page.route(
    "**/api/workshop",
    (route) => route.fulfill({ json: { families: [], fields: [] } }),
    { times: 1 },
  );
  await page.goto("/items.html?new=workshop&q=roller");
  const dialog = page.getByRole("dialog", { name: "New part", exact: true });
  const picker = dialog.getByLabel("Catalog family");
  // A catalog family can have its own specification called Type.
  const type = dialog
    .getByLabel("Type", { exact: true })
    .filter({ has: page.locator('option[value="tool"]') });
  await expect(dialog.getByLabel("Include in catalog")).toBeChecked();
  await expect(dialog.getByLabel("Part source")).toHaveValue("purchased");
  await expect(dialog).toContainText("Create a family");
  await dialog.getByLabel("Part Name (Specific)").fill("Roller gauge");
  const popup = context.waitForEvent("page");
  await dialog.getByRole("link", { name: /New family/ }).click();
  const tab = await popup;
  await expect(tab.getByLabel("Family name", { exact: true })).toBeVisible();
  await tab.close();
  await button(dialog, "Refresh families").click();
  await picker.selectOption("f-calipers");
  await expect(type).toHaveValue("tool");
  await expect(dialog.getByLabel("Part Name (Specific)")).toHaveValue(
    "Roller gauge",
  );
  await type.selectOption("part");
  await picker.selectOption("f-multimeter");
  await expect(type).toHaveValue("part");
  await button(dialog, "Cancel").click();
  await expect(page).toHaveURL(/items\.html\?q=roller$/);
  await page.reload();
  await expect(button(page, "New part")).toBeEnabled();
  await expect(dialog).toBeHidden();
});

test("Workshop creation replays one save with the selected family, identity and specifications", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read } = await fixture({ request, context, baseURL });
  const saves = [];
  await page.route("**" + library, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    saves.push(route.request().postDataJSON());
    if (saves.length === 1) {
      const result = await route.fetch();
      expect(result.ok(), await result.text()).toBe(true);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/items.html?new=workshop&family=f-resistor");
  const dialog = page.getByRole("dialog", { name: "New part", exact: true });
  const picker = dialog.getByLabel("Catalog family");
  await expect(picker).toHaveValue("f-resistor");
  await dialog.getByLabel("Part Name (Specific)").fill("Precision resistor");
  await dialog.getByLabel("Manufacturer", { exact: true }).fill("Acme");
  await dialog.getByLabel("Manufacturer part number").fill("AX-10");
  const show = dialog.getByLabel(
    "Show fields usually filled in for an assembly",
  );
  if (await show.isVisible()) await show.check();
  const resistance = dialog.locator(
    '[data-field-id="f-resistor-resistance"] input',
  );
  await resistance.fill("220");
  await picker.selectOption("f-capacitor");
  await picker.selectOption("f-resistor");
  await expect(resistance).toHaveValue("220");
  await button(dialog, "Create part").click();
  await expect(dialog.getByRole("alert")).toContainText("Save unconfirmed");
  await button(dialog, "Create part").click();
  await expect(
    button(page.locator("#workshop-detail"), "Edit product"),
  ).toBeVisible();
  expect(saves).toHaveLength(2);
  expect(saves[1]).toEqual(saves[0]);
  expect(saves[0].workshop).toMatchObject({
    familyId: "f-resistor",
    manufacturer: "Acme",
    mpn: "AX-10",
    fieldValues: { "f-resistor-resistance": 220 },
  });
  const { items } = await read(library);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    workshopListed: true,
    familyId: "f-resistor",
    productId: new URL(page.url()).searchParams.get("product"),
  });
  expect(items[0].part_number).not.toBe("AX-10");
  expect((await read("/api/workshop")).products).toHaveLength(1);
});

test("A numbered item can join and leave Workshop without losing its identity or directory filters", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read } = await fixture({ request, context, baseURL });
  await page.goto("/items.html");
  await button(await draft(page, "Beam gauge"), "Create part").click();
  await expect(page).toHaveURL(standalone);
  const [original] = (await read(library)).items;
  const filters = "/items.html?q=beam&type=Part&sort=name";
  await page.goto(
    filters +
      "&membership=" +
      original.itemId +
      "&project=" +
      original.projectId,
  );
  const editor = page.getByRole("dialog", { name: "Catalog listing" });
  const include = editor.getByLabel("Include in catalog");
  await include.check();
  await editor.getByLabel("Catalog family").selectOption("f-calipers");
  await editor.getByLabel("Manufacturer", { exact: true }).fill("Beam");
  await button(editor, "Save").click();
  const rows = page.locator("#items-list tr");
  await expect(
    rows.getByRole("link", { name: "Catalog", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname + url.search === filters);
  const [listed] = (await read(library)).items;
  expect(listed).toMatchObject({
    itemId: original.itemId,
    part_number: original.part_number,
    workshopListed: true,
  });
  await openFilters(page);
  const filter = page.getByRole("combobox", { name: "Assembly" });
  await filter.selectOption("workshop");
  await chooseDestination(page, rows, "Edit catalog listing");
  await expect(include).toBeChecked();
  await expect(editor).toContainText("all uses");
  await include.uncheck();
  await button(editor, "Save").click();
  await expect(rows).toHaveCount(0);
  await openFilters(page);
  await expect(filter).toHaveValue("workshop");
  await filter.selectOption("");
  await expect(rows).toContainText("Beam gauge");
  await button(rows, "Add to").click();
  await expect(menuItem(page, "Add to catalog")).toBeVisible();
  const [after] = (await read(library)).items;
  expect(after).toMatchObject({
    itemId: original.itemId,
    productId: listed.productId,
    workshopListed: false,
  });
});

test("Review a stale quantity before retrying, and never double an increment on a lost response", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, add, project } = await fixture({ request, context, baseURL });
  const id = await project("Bench");
  const item = await add(id, "/items", {
    details: { name: "Shim" },
    build: { quantity: 2, unit: "mm" },
  });
  await page.goto("/items.html?q=shim");
  const row = page.locator("#items-list tr");
  await chooseDestination(page, row, "Add to assembly");
  const dialog = page.getByRole("dialog", { name: "Add to assembly" });
  const action = dialog.getByLabel("Action", { exact: true });
  await action.selectOption({ label: "Increase quantity" });
  const delta = dialog.getByLabel("Increase by", { exact: true });
  await delta.fill("0.1");
  await expect(dialog.getByLabel("Unit", { exact: true })).toHaveJSProperty(
    "readOnly",
    true,
  );
  const endpoint = projects + "/" + id + "/occurrences/" + item.occurrenceId;
  const changed = await context.request.patch(endpoint, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: item.revision,
      build: { quantity: 3, unit: "mm" },
    },
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  await button(dialog, "Add to assembly").click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Choose the assembly again",
  );
  await dialog.getByLabel("Assembly", { exact: true }).selectOption(id);
  await expect(action).toHaveValue("");
  await action.selectOption({ label: "Increase quantity" });
  await expect(delta).toHaveValue("0.1");
  await expect(dialog).toContainText("3.1 mm");

  const ids = [];
  await page.route("**" + endpoint, async (route) => {
    ids.push(route.request().postDataJSON().operationId);
    if (ids.length > 1) return route.continue();
    const saved = await route.fetch();
    expect(saved.ok(), await saved.text()).toBe(true);
    return route.fulfill({ status: 503, json: { error: "Response lost" } });
  });
  await button(dialog, "Add to assembly").click();
  await expect(dialog.getByRole("alert")).toContainText("Response lost");
  await savePlacement(page, dialog, id);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect((await read(library)).items[0].uses).toMatchObject([
    { quantity: 3.1, unit: "mm", occurrenceId: item.occurrenceId },
  ]);
});

test("Linking a duplicate keeps its placement and lists both projects under the original", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, add, project } = await fixture({ request, context, baseURL });
  const source = await project("Drive unit");
  const part = await add(source, "/items", {
    details: { name: "Test collar" },
    build: { quantity: 3 },
  });
  // A restored project retains the same local IDs and number. Both the
  // confirmation and the final link must use the project as part of the key.
  const backup = await context.request.get(projects + "/" + source + "/export");
  expect(backup.ok()).toBe(true);
  const target = crypto.randomUUID();
  const base = projects + "/" + target;
  const copy = await context.request.post(
    base + "/import-copy?name=Test%20rig",
    {
      headers: {
        origin: baseURL,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": "new",
      },
      data: await backup.body(),
    },
  );
  expect(copy.ok(), await copy.text()).toBe(true);
  const parent = await add(target, "/items", {
    details: { name: "Mount", is_assembly: true },
  });
  await add(target, "/occurrences/move", {
    ids: [part.occurrenceId],
    parentId: parent.occurrenceId,
  });
  await page.goto("/project.html?project=" + target + "&item=" + part.itemId);
  const image = "default-code-photo.webp";
  await page.getByLabel("Photo library files").setInputFiles("assets/" + image);
  await expect(
    page.getByRole("region", { name: "Photo viewer" }).locator("img"),
  ).toHaveAttribute("alt", image);
  const before = await read(base + "/state");
  const { part_number } = before.items.find((i) => i.id === part.itemId);
  await add(source, "/items/" + part.itemId + "/revisions", {
    details: { name: "Drive collar", part_number },
    build: { quantity: 7 },
    entryDetails: { whatChanged: "Final geometry" },
  });

  await page.goto("/items.html");
  const rows = page.locator("#items-list tr").filter({ hasText: part_number });
  await expect(rows.locator(".item-number-warning")).toHaveCount(2);
  await page.goto("/project.html?project=" + target + "&view=settings");
  const table = page.getByRole("table", { name: "Duplicate part numbers" });
  const row = table.getByRole("row").filter({ hasText: part_number });
  for (const label of ["Test collar", "Drive collar", "Drive unit", "Rev B"])
    await expect(row).toContainText(label);
  const confirm = page.getByRole("dialog", { name: "Confirm original part" });
  await button(row, "Use original").click();
  await expect(confirm).toContainText("Drive unit");
  await button(confirm, "Cancel").click();
  expect((await read(base + "/state")).project.revision).toBe(
    before.project.revision,
  );
  await button(row, "Use original").click();
  await button(confirm, "Link part").click();
  await expect(table).toHaveCount(0);
  const saved = await read(base + "/state");
  expect(saved.occurrences).toEqual(before.occurrences);
  expect(saved.media).toEqual(before.media);
  expect(saved.libraryLinks).toEqual([
    {
      project_id: target,
      item_id: part.itemId,
      source_project_id: source,
      source_item_id: part.itemId,
      source_revision: 2,
    },
  ]);

  await page.goto("/items.html");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Drive collar");
  await expect(rows).not.toContainText("Duplicate number");
  await rows.locator("summary").click();
  const uses = rows.locator(".item-location");
  await expect(uses.filter({ hasText: "Drive unit" })).toContainText(
    "Requires 7 pcs",
  );
  const local = uses.filter({ hasText: "Test rig" });
  await expect(local).toContainText("Requires 3 pcs");
  await local.getByRole("link").click();
  await expect(page.locator(".project-part-identity")).toContainText(
    "This assembly uses revision B",
  );
  const placement = page.url();
  const photos = page.locator('[data-section="local-photos"]');
  await photos.locator(":scope > summary").click();
  await expect(photos.locator("img")).toHaveAttribute("alt", image);
  await expect(button(photos, "Add photos")).toHaveCount(0);
  await button(page, "View local history").click();
  await expect(page.getByLabel("Scope", { exact: true })).toHaveValue(
    part.itemId,
  );
  await page
    .locator(".project-history-list [data-event-id]")
    .filter({ hasText: "Linked to original part" })
    .click();
  const detail = page.locator(".project-history-detail");
  await expect(detail).toContainText("Before linking");
  await expect(detail).toContainText("Test collar");
  await page.goto(placement);
  await page.getByRole("link", { name: "Open original" }).click();
  const original = saved.libraryItems.find(
    (row) => row.projectId === source && row.itemId === part.itemId,
  );
  const direct = "/project.html?partId=" + original.partId + "&from=parts";
  await expect(page).toHaveURL(direct);
  await page.goto(placement + "&from=parts");
  await expect(page).toHaveURL(direct);
  await expect(page.locator(".project-part-overview")).toContainText(
    "Drive collar",
  );
});

test("A failed directory refresh keeps the saved link and retries only the read", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, add, project } = await fixture({ request, context, baseURL });
  const id = await project("Receiver");
  await add(await project("Original"), "/items", {
    details: { name: "Roller" },
  });
  await page.goto("/items.html");
  await chooseDestination(
    page,
    page.locator("#items-list tr"),
    "Add to assembly",
  );
  const dialog = page.getByRole("dialog", { name: "Add to assembly" });
  await dialog.getByLabel("Assembly", { exact: true }).selectOption(id);
  await page.route(
    "**" + library,
    (route) =>
      route.fulfill({ status: 503, json: { error: "Refresh interrupted" } }),
    { times: 1 },
  );
  await button(dialog, "Add to assembly").click();
  await expect(page.locator("#items-error")).toContainText(
    "Refresh interrupted",
  );
  await expect(
    page.locator("#items-success").getByRole("link", { name: "Open assembly" }),
  ).toBeVisible();
  await button(page.locator("#items-error"), "Retry").click();
  await expect(page.locator("#items-list tr")).toContainText("Receiver");
  expect(
    (await read(library)).items[0].uses.filter((use) => use.projectId === id),
  ).toHaveLength(1);
});

test("Parts keeps engineering transfers separate from manufacturing assignments and supports filtering by both", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project, add } = await fixture({ request, context, baseURL });
  const source = await project("Pump");
  const part = await add(source, "/items", {
    assignNumber: false,
    details: { name: "Shaft", part_number: "AP5" },
  });
  await add(source, "/items", {
    assignNumber: false,
    details: { name: "Cover", part_number: "AP6" },
  });
  const path = "/api/project-engine/responsibilities";
  const first = await read(path);
  const target = first.records.find(
    (r) => r.kind === "part" && r.itemId === part.itemId,
  );
  const wes = first.people.find((p) => p.name === "Wes").id;
  const wyatt = first.people.find((p) => p.name === "Wyatt").id;
  let revision = first.revision;
  for (const ownerId of [wyatt, wes]) {
    const response = await context.request.post(path, {
      headers: { origin: new URL(baseURL).origin },
      data: {
        revision,
        operationId: crypto.randomUUID(),
        action: "transfer",
        ids: [target.id],
        ownerId,
        note: "Internal briefing",
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    revision = (await response.json()).revision;
  }
  const directory = await read(library);
  expect(JSON.stringify(directory)).not.toContain("Internal briefing");
  const { partId } = directory.items.find(
    (item) => item.itemId === part.itemId,
  );
  await page.goto("/items.html");
  const rows = page.locator("#items-list tr");
  const owner = page.getByRole("combobox", {
    name: "Engineering owner for AP5",
    exact: true,
  });
  const second = page.getByRole("combobox", {
    name: "Engineering owner for AP6",
    exact: true,
  });
  await expect(owner).toHaveValue(wes);
  await expect(second).toHaveValue("");
  await expect(page.locator("#items-owner")).toBeHidden();
  const assign = page.getByRole("combobox", {
    name: "Manufacturing owner for AP5",
    exact: true,
  });
  await expect(assign).toHaveValue("");
  async function change(id, transfer = false) {
    const receipt = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/inventory") && r.request().method() === "POST",
    );
    await assign.selectOption(id);
    if (transfer) await button(page, "Transfer").click();
    const result = await receipt;
    expect(result.ok(), await result.text()).toBe(true);
    await expect(page.locator(".items-panel")).not.toHaveAttribute("inert");
    await expect(assign).toHaveValue(id);
  }
  await change(wyatt);
  await expect(page.locator("#items-success")).toContainText(
    "Manufacturing owner for AP5 set to Wyatt.",
  );
  await page.reload();
  await expect(assign).toHaveValue(wyatt);
  await expect(owner).toHaveValue(wes);
  await expect(second).toHaveValue("");
  await expect(page.locator("#items-mfg")).toBeHidden();
  await page.locator("#items-criteria").click();
  await expect(
    page.getByRole("combobox", { name: "Engineering owner", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#items-mfg")).toBeVisible();
  await page.selectOption("#items-mfg", wyatt);
  await expect(rows).toHaveCount(1);
  await page.selectOption("#items-owner", "unassigned");
  await expect(rows).toHaveCount(0);
  await page.selectOption("#items-owner", wes);
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(page.locator("#items-mfg")).toHaveValue(wyatt);
  await expect(page.locator("#items-owner")).toHaveValue(wes);
  await page.locator("#items-clear").click();
  await expect(rows).toHaveCount(2);
  await openColumns(page);
  await page.locator('#items-columns-choices [data-field="mfg"]').uncheck();
  await expect(assign).toHaveCount(0);
  await page.goto("/items.html?partId=" + partId + "&assign=manufacturing");
  await expect(rows).toHaveCount(1);
  await expect(assign).toBeFocused();
  await expect(assign.locator('option[value=""]')).toHaveCount(0);
  await expect(owner.locator('option[value=""]')).toHaveCount(0);
  await assign.selectOption(wes);
  await button(page, "Cancel").click();
  await expect(assign).toHaveValue(wyatt);
  await change(wes, true);
  await page.reload();
  await expect(assign).toHaveValue(wes);
  await expect(owner).toHaveValue(wes);
  await openColumns(page);
  await page.locator('#items-columns-choices [data-field="owner"]').uncheck();
  await expect(owner).toHaveCount(0);
  await page.goto("/items.html?partId=" + partId + "&assign=engineering");
  await expect(owner).toBeFocused();
  await page.setViewportSize({ width: 320, height: 720 });
  await owner.selectOption(wyatt);
  await expect(page.locator("#items-success")).toContainText(
    "from Wes to Wyatt",
  );
  await button(page, "Cancel").press("Escape");
  await expect(owner).toHaveValue(wes);
  const transfer = page.waitForResponse(
    (r) =>
      r.url().includes(path + "?view=part-owners") &&
      r.request().method() === "POST",
  );
  await owner.selectOption(wyatt);
  await button(page, "Transfer").click();
  const result = await transfer;
  expect(result.ok()).toBeTruthy();
  expect(await result.text()).not.toContain("Internal briefing");
  await expect(page.locator("#items-success")).toContainText(
    "Engineering owner for AP5 transferred from Wes to Wyatt.",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.reload();
  await expect(owner).toHaveValue(wyatt);
  const current = (await read(path)).records.find((r) => r.id === target.id);
  expect(current.ownerId).toBe(wyatt);
  expect(current.activity[0].summary).toContain(
    "Ownership transferred from Wes to Wyatt",
  );
  await page.goto("/items.html");
  await expect(assign).toHaveValue(wes);
  await openColumns(page);
  await page.locator('#items-columns-choices [data-field="owner"]').check();
  await page.locator("#items-columns-done").click();
  await expect(second).toHaveValue("");
  await second.selectOption(wes);
  await expect(page.locator("#items-success")).toContainText(
    "Engineering owner for AP6 set to Wes.",
  );
  await expect(owner).toHaveValue(wyatt);
  await page.reload();
  await expect(second).toHaveValue(wes);
  const directoryBefore = await read("/api/team");
  const renamed = await context.request.post("/api/team", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      action: "rename",
      id: wes,
      name: "Wesley",
      kind: "people",
      expectedRevision: directoryBefore.revision,
    },
  });
  expect(renamed.ok(), await renamed.text()).toBeTruthy();
  // A settings tab invalidates the existing directory when a name changes.
  const settings = await context.newPage();
  await settings.goto("/items.html");
  await settings.evaluate(
    (revision) => {
      localStorage.setItem("buildingschmidt:team-changed", revision);
    },
    (await renamed.json()).revision,
  );
  await expect(second.locator("option:checked")).toHaveText("Wesley");
  await expect(assign.locator("option:checked")).toHaveText("Wesley");
  await page.reload();
  await expect(second).toHaveValue(wes);
  await expect(assign).toHaveValue(wes);
  await expect(owner).toHaveValue(wyatt);
  await openFilters(page);
  await page.selectOption("#items-owner", wes);
  await expect(rows).toHaveCount(1);
  await expect(second).toHaveValue(wes);
});

test("A stale Parts tab cannot overwrite an engineering assignment made in another tab", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { project, add } = await fixture({ request, context, baseURL });
  await add(await project("Pump"), "/items", {
    assignNumber: false,
    details: { name: "Cover", part_number: "AP6" },
  });
  const other = await context.newPage();
  const owner = (tab) =>
    tab.getByRole("combobox", {
      name: "Engineering owner for AP6",
      exact: true,
    });
  for (const tab of [page, other]) {
    await tab.goto("/items.html");
    await expect(owner(tab)).toHaveValue("");
  }
  await owner(other).selectOption({ label: "Wes" });
  await expect(other.locator("#items-success")).toContainText("set to Wes.");
  await owner(page).selectOption({ label: "Wyatt" });
  await expect(page.locator("#items-error")).toContainText(
    "Engineering ownership changed.",
  );
  await button(page.locator("#items-error"), "Refresh").click();
  await expect(owner(page).locator("option:checked")).toHaveText("Wes");
  await expect(
    page.getByRole("combobox", {
      name: "Manufacturing owner for AP6",
      exact: true,
    }),
  ).toHaveValue("");
});

test("Parts saves column visibility and sizes, supports mouse, keyboard and fit, and keeps a part link on mobile", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { project, add } = await fixture({ request, context, baseURL });
  await add(await project("Pump"), "/items", {
    assignNumber: false,
    details: { name: "Valve", part_number: "AP5" },
  });
  await page.goto("/items.html");
  const resize = page.getByRole("separator", { name: "Resize Name column" });
  const heading = page.getByRole("columnheader", { name: "Name", exact: true });
  await expect(heading).toBeVisible();
  const before = (await heading.boundingBox()).width;
  const box = await resize.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 63, y, { steps: 3 });
  await page.mouse.up();
  await expect(resize).toHaveAttribute("aria-valuenow", String(before + 63));
  expect((await heading.boundingBox()).width).toBe(before + 63);
  await resize.press("ArrowRight");
  await expect(resize).toHaveAttribute("aria-valuenow", String(before + 79));
  await openColumns(page);
  for (const k of ["qty", "number", "where"])
    await page
      .locator('#items-columns-choices [data-field="' + k + '"]')
      .uncheck();
  await expect(
    page.locator('#items-columns-choices [data-field="name"]'),
  ).toBeDisabled();
  await page.locator('#items-columns-choices [data-field="committed"]').check();
  await page.locator("#items-columns-done").click();
  await page.reload();
  await expect(resize).toHaveAttribute("aria-valuenow", String(before + 79));
  expect((await heading.boundingBox()).width).toBe(before + 79);
  await expect(page.locator('#items-list td[data-field="qty"]')).toHaveCount(0);
  await expect(
    page.locator('#items-list td[data-field="committed"]'),
  ).toHaveCount(1);
  await expect(button(page, "Add to")).toBeVisible();
  await resize.dblclick();
  expect((await heading.boundingBox()).width).toBeLessThan(before);
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(
    page.getByRole("link", { name: "Valve", exact: true }),
  ).toBeVisible();
  await openColumns(page);
  await page.locator("#items-fit").click();
  await page.locator("#items-columns-reset").click();
  await page.locator("#items-columns-done").click();
  await expect(
    page.getByRole("link", { name: "AP5", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#items-list td")).toHaveCount(9);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test("The part type filter stays accessible on a narrow phone", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { project, add } = await fixture({ request, context, baseURL });
  const id = await project("Inspection");
  await add(id, "/items", { details: { name: "Slide" } });
  await add(id, "/items", { details: { name: "Gauge", is_tool: true } });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/items.html");
  const views = page.getByRole("navigation", { name: "Part views" });
  const development = views.getByRole("link", { name: "Development" });
  const rows = page.locator("#items-list [data-catalog-id]");
  await expect(rows).toHaveCount(2);
  await expect(button(views, "Components")).toHaveCount(0);
  await expect(development).toHaveCount(0);
  await button(views, "Collections").click();
  await expect(development).toBeVisible();
  await button(views, "Part lists").click();
  await openFilters(page);
  const type = page.locator("#items-type");
  await type.selectOption("Part");
  await page.locator("#items-criteria-done").click();
  await expect(rows).toHaveText([/Slide/]);
  await page.reload();
  await expect(rows).toHaveText([/Slide/]);
  await openFilters(page);
  await expect(type).toHaveValue("Part");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(type).toBeVisible();
  await expect(type).toHaveValue("Part");
});

test("Collection changes preserve the BOM and survive reloads on a phone", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { project, add, read } = await fixture({ request, context, baseURL });
  const id = await project("Drive train");
  const housing = await add(id, "/items", {
    details: { name: "Housing assembly", is_assembly: true },
  });
  await add(id, "/items", {
    details: { name: "Ball bearing" },
    parentId: housing.occurrenceId,
    build: { quantity: 2 },
  });
  await add(id, "/items", { details: { name: "Setup gauge", is_tool: true } });
  const initial = await read(library);
  const part = initial.items.find((p) => p.name === "Housing assembly");
  const browser = page.locator("#parts-rail"),
    editor = page.locator("#parts-organize");
  await page.goto("/items.html");
  await button(browser, "Collections").click();
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await button(browser, "New collection").click();
  const wizard = page.getByRole("dialog", { name: "New collection" });
  await wizard.getByLabel("Collection name").fill("Qualification");
  await button(wizard, "Next").click();
  await expect(wizard.getByRole("searchbox")).toHaveCount(0);
  await expect(button(wizard, "Add existing parts")).toBeVisible();
  await button(wizard, "Create collection").click();
  await expect(
    page.getByRole("button", { name: /^Switch collection,.*Qualification/ }),
  ).toBeVisible();
  await button(page, "Add parts").click();
  await editor.getByRole("checkbox", { name: /Housing assembly/ }).check();
  await editor.getByRole("checkbox", { name: /Setup gauge/ }).check();
  await button(editor, "Save selection").click();
  const rows = page.locator("#items-list [data-catalog-id]");
  await expect(rows).toHaveCount(2);
  await button(page.locator("#parts-context"), "More").click();
  await button(page, "Compare with BOM").click();
  await expect(editor.getByLabel("Compare with assembly")).toHaveValue(
    part.partId,
  );
  await expect(editor).toContainText("× 2 pcs");
  await button(editor, "Collect").click();
  await button(editor, "Remove").click();
  await button(editor, "Save membership").click();
  await expect(rows.filter({ hasText: "Ball bearing" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Setup gauge" })).toHaveCount(0);
  await button(page.locator("#parts-context"), "More").click();
  await button(page, "Edit collection").click();
  await editor.getByLabel("Collection name").fill("Final inspection");
  await button(editor, "Save collection").click();
  await expect(
    page.getByRole("heading", { name: "Final inspection" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 375, height: 780 });
  await page.reload();
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await expect(button(browser, "Manage collections")).toBeVisible();
  await button(browser, "Final inspection").click();
  await button(page.locator("#parts-context"), "More").click();
  await button(page, "Edit collection").click();
  await button(editor, "Delete collection").click();
  await button(editor, "Delete collection").click();
  await expect(rows).toHaveCount(3);
  await expect(page.locator("#items-success")).toContainText(
    "All parts retained",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await read(library)).items).toEqual(initial.items);
});

test("My parts and common stock are independent of inventory and survive bulk collection edits", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { project, add, read } = await fixture({ request, context, baseURL });
  const id = await project("Endurance");
  await add(id, "/items", { details: { name: "Contact ring" } });
  await add(id, "/items", { details: { name: "Bushing" } });
  const initial = await read(library);
  const browser = page.locator("#parts-rail"),
    editor = page.locator("#parts-organize"),
    rows = page.locator("#items-list [data-catalog-id]");
  const personal = "/api/project-engine/my-parts";
  const contact = initial.items.find((p) => p.name === "Contact ring");
  const choice = await context.request.put(personal, {
    headers: { origin: new URL(baseURL).origin },
    data: { ...(await read(personal)), parts: [contact.partId] },
  });
  expect(choice.ok(), await choice.text()).toBe(true);
  await page.goto("/items.html");
  await expect(rows).toHaveCount(2);
  await expect(rows.getByRole("button", { name: /^Pin / })).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Select all filtered parts" })
    .check();
  await button(page.locator(".bulk-owners"), "Organize").click();
  await expect(editor.getByLabel("Pinned")).toHaveCount(0);
  await editor.getByLabel("Common parts").check();
  await editor.getByLabel("New collection (optional)").fill("Spares");
  await button(editor, "Save changes").click();
  await expect(page.locator("#items-success")).toContainText(
    "Saved collections",
  );
  await button(browser, "Common parts").click();
  await expect(rows).toHaveCount(2);
  await chooseDestination(
    page,
    rows.filter({ hasText: "Bushing" }),
    "Organize",
  );
  await editor.getByLabel("Common parts").uncheck();
  await button(editor, "Save changes").click();
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(rows).toContainText("Contact ring");
  await button(browser, "Collections").click();
  await button(browser, "All collections").click();
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await button(browser, "Spares").click();
  await expect(rows).toHaveCount(2);
  await button(browser, "Part lists").click();
  await page.goto("/items.html?category=mine");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Contact ring");
  expect((await read(library)).items).toEqual(initial.items);
});

test("A legacy collection opens its original assembly workspace and compares direct components", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { add, project, read } = await fixture({ request, context, baseURL });
  const id = await project("Slip Ring Development");
  const source = await add(id, "/items", {
    details: { name: "Rotor", is_assembly: true },
    build: { quantity: 3 },
  });
  await add(id, "/items", {
    details: { name: "Copper Contact Ring" },
    parentId: source.occurrenceId,
    build: { quantity: 6 },
  });
  await add(id, "/items", {
    details: { name: "Bearing housing" },
    build: { quantity: 2 },
  });
  await page.goto("/items.html");
  const rail = page.locator("#parts-rail");
  await button(rail, "Collections").click();
  await button(rail, "All collections").click();
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await button(rail, "Slip Ring Development").click();
  const root = page.locator("#parts-workspaces a");
  await expect(root).toHaveAttribute("href", "/project.html?project=" + id);
  await expect(page.locator("#items-list [data-catalog-id]")).toHaveCount(3);
  await button(page.locator("#parts-context"), "More").click();
  await button(page, "Compare with BOM").click();
  const panel = page.locator("#parts-organize");
  await expect(panel.getByLabel("Compare with assembly")).toHaveValue(
    "workspace:" + id,
  );
  const direct = panel.locator("section").last();
  await expect(direct).toContainText("× 3 pcs");
  await expect(direct).toContainText("× 2 pcs");
  await expect(direct).not.toContainText("Copper Contact Ring");
  const libraryState = await read(library);
  const rotor = libraryState.items.find((item) => item.name === "Rotor");
  await panel.getByLabel("Compare with assembly").selectOption(rotor.partId);
  await expect(direct).toContainText("× 6 pcs");
  await page.setViewportSize({ width: 360, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button(panel, "Close").click();
  await root.click();
  await expect(page.locator(".project-tree")).toContainText("Rotor");
});

test("A part changes directory views with its first and last component, retaining its number", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { add, project, read } = await fixture({ request, context, baseURL });
  const id = await project("Test stand");
  const hub = await add(id, "/items", { details: { name: "Fixture hub" } });
  const first = await add(id, "/items", {
    details: { name: "Indexing insert" },
    parentId: hub.occurrenceId,
    autoAssembly: true,
  });
  const original = (await read(library)).items.find(
    (item) => item.itemId === hub.itemId,
  );
  await page.goto("/items.html");
  await openFilters(page);
  await page.locator("#items-type").selectOption("Subassembly");
  const rows = page.locator("#items-list [data-catalog-id]");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('[data-field="type"]')).toHaveText("Assembly");
  await expect(rows).toContainText(original.part_number);
  await add(id, "/occurrences/move", {
    ids: [first.occurrenceId],
    parentId: null,
  });
  await page.reload();
  await expect(page.locator("#items-empty")).toBeVisible();
  await openFilters(page);
  await page.locator("#items-type").selectOption("Part");
  await expect(rows).toHaveCount(2);
  const after = rows.filter({ hasText: "Fixture hub" });
  await expect(after.locator('[data-field="type"]')).toHaveText("Component");
  await expect(after).toContainText(original.part_number);
});
