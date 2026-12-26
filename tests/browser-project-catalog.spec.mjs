import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import { expect, test } from "@playwright/test";

const defaults = [
  "Project number",
  "Project",
  "Category",
  "Date modified",
  "Date created",
  "Size",
  "Part qty",
];

async function setup({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const base = "/api/project-engine/projects";
  async function create(project, category, quantity) {
    const target = base + "/" + crypto.randomUUID();
    const post = async (path, expectedRevision, data) => {
      const result = await context.request.post(target + path, {
        headers: { origin },
        data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
      });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    };
    const saved = await post("", null, { name: project, category });
    if (quantity)
      await post("/items", saved.revision, {
        details: { name: project + " leg" },
        build: { quantity },
      });
  }
  await create("Controller", "Software / Apps", 0);
  await create("Bench frame", "Major Projects", 8);
  await create("Test rig", "Simple Stuff", 2);
  return base;
}

test("project directory previews, groups and filters saved categories while keeping project names directly accessible", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const base = await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto("/project.html");
  const panel = page.locator("[data-project-catalog]");
  const table = panel.getByRole("table", { name: "Assembly workspaces" });
  const preview = panel.getByLabel("Workspace preview");
  const filter = panel.getByLabel("Filter workspaces by category");
  const thumbnails = panel.getByLabel("Thumbnails");
  const rows = table.locator("tbody tr.ui-project-card");
  const byTitle = (title) =>
    panel.getByRole("button", { name: title, exact: true });
  await expect(table.getByRole("columnheader")).toHaveText(defaults);
  const numbers = rows.locator("td:first-child");
  const numberHeader = table.getByRole("columnheader").first();
  const view = panel.getByLabel("Workspace view");
  const pane = panel.getByRole("checkbox", { name: "Preview pane" });
  await expect(pane).toBeChecked();
  const controls = [
    byTitle("New workspace"),
    panel.getByLabel("Search workspaces"),
    filter,
    panel.getByLabel("Filter workspaces by owner"),
    panel.getByLabel("Workspace sort order"),
    byTitle("Columns"),
    view,
    panel.getByLabel("Group by category"),
    thumbnails,
    pane,
  ];
  for (const width of [1013, 1440]) {
    await page.setViewportSize({ width, height: 970 });
    const boxes = await Promise.all(
      controls.map((control) => control.boundingBox()),
    );
    for (const [i, box] of boxes.entries()) {
      if (i) expect(box.x).toBeGreaterThan(boxes[i - 1].x + boxes[i - 1].width);
      expect(
        Math.abs(box.y + box.height / 2 - boxes[0].y - boxes[0].height / 2),
      ).toBeLessThan(2);
    }
    expect(
      await panel
        .locator(".ui-directory-toolbar")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await pane.uncheck();
  await expect(preview).toBeHidden();
  await pane.check();
  await expect(preview).toBeVisible();
  await byTitle("Project number").click();
  await expect(numberHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(numbers).toHaveText(["P1001", "P1002", "P1003"]);
  await byTitle("Project number").click();
  await expect(numberHeader).toHaveAttribute("aria-sort", "descending");
  await expect(numbers).toHaveText(["P1003", "P1002", "P1001"]);
  await page.reload();
  await expect(panel.getByLabel("Workspace sort order")).toHaveValue(
    "number_desc",
  );
  await expect(numbers).toHaveText(["P1003", "P1002", "P1001"]);
  const bench = rows.nth(1).getByRole("cell").nth(1);
  await expect(bench).toContainText("Bench frame");
  await expect(bench).not.toContainText("P1002");
  const openByNumber = async () => {
    await byTitle("P1002").click();
    await expect(
      page.getByRole("heading", { name: "P1002 — Bench frame", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "All workspaces", exact: true })
      .click();
    await expect(panel).toBeVisible();
  };
  await openByNumber();
  await view.selectOption("list");
  await expect(numberHeader).toHaveText("Project number");
  await expect(numbers.nth(1)).toHaveText("P1002");
  await expect(bench).not.toContainText("P1002");
  await openByNumber();
  await view.selectOption("tiles");
  await expect(
    panel.getByRole("article").filter({ hasText: "Bench frame" }),
  ).toContainText("P1002");
  await openByNumber();
  await view.selectOption("details");
  await byTitle("Part qty").click();
  await expect(rows.first()).toContainText("Bench frame");
  await rows.nth(1).getByRole("cell").last().click();
  await expect(preview.getByRole("heading")).toHaveText("Test rig");
  await rows.first().getByRole("cell").last().click();
  await expect(preview.getByRole("heading")).toHaveText("Bench frame");
  await expect(preview).toContainText("P1002");
  await expect(preview).toContainText("8 total · 1 unique");
  const separator = panel.getByRole("separator", { name: "Preview width" });
  await separator.press("ArrowLeft");
  await expect(separator).toHaveAttribute("aria-valuenow", "30");
  await byTitle("P1002").press("ArrowDown");
  await expect(byTitle("P1003")).toBeFocused();
  await expect(preview.getByRole("heading")).toHaveText("Test rig");
  await byTitle("Open P1003 — Test rig").press("ArrowUp");
  await expect(byTitle("Open P1002 — Bench frame")).toBeFocused();
  await expect(preview.getByRole("heading")).toHaveText("Bench frame");
  await byTitle("Close preview").click();
  await expect(preview).toBeHidden();
  await expect(pane).not.toBeChecked();
  await expect(pane).toBeFocused();
  await expect(table.locator(".project-row-photo")).toHaveCount(3);
  await thumbnails.uncheck();
  await byTitle("Category").click();
  await expect(rows.nth(1)).toContainText("Test rig");
  await byTitle("Category").click();
  await expect(rows.first()).toContainText("Controller");
  await filter.selectOption("Simple Stuff");
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Test rig");
  await expect(numbers).toHaveText(["P1003"]);
  await expect(filter).toHaveValue("Simple Stuff");
  await expect(thumbnails).not.toBeChecked();
  await expect(pane).not.toBeChecked();
  await expect(table.locator(".project-row-photo")).toHaveCount(0);
  await expect(preview).toBeHidden();
  await byTitle("Show all workspaces").click();
  await panel.getByLabel("Group by category").check();
  const group = byTitle("Simple Stuff · 1 workspace · 2 parts");
  await group.click();
  await expect(rows).toHaveCount(2);
  await group.click();
  await expect(rows).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 860 });
  await pane.check();
  await expect(preview).toBeVisible();
  await pane.uncheck();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await panel.getByRole("button", { name: /^Open P\d+ — Test rig$/ }).click();
  await openProjectNavigation(page);
  await page
    .getByRole("button", { name: "Workspace settings", exact: true })
    .click();
  await page
    .getByLabel("Project category", { exact: true })
    .selectOption("Major Projects");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().includes(base + "/"),
  );
  await page
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  expect((await saved).ok()).toBe(true);
  await expect(
    page.getByRole("button", { name: "Save settings", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "All workspaces", exact: true }).click();
  await filter.selectOption("Major Projects");
  await expect(rows).toHaveCount(2);
});

test("Projects reorders and resizes fields without sorting and keeps widths with their headers", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto("/project.html");
  const table = page.getByRole("table", { name: "Assembly workspaces" });
  const headers = table.getByRole("columnheader");
  const category = table.getByRole("button", { name: "Category", exact: true });
  const divider = table.getByRole("separator", {
    name: "Resize Category column",
  });
  const column = headers.filter({ hasText: /^Category$/ });
  await expect(headers).toHaveText(defaults);
  await divider.hover();
  const before = Number(await divider.getAttribute("aria-valuenow"));
  const box = await divider.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 85, y, { steps: 5 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute("aria-valuenow", String(before + 85));
  await divider.press("ArrowRight");
  const width = before + 101;
  await expect(divider).toHaveAttribute("aria-valuenow", String(width));
  await category.dragTo(
    table.getByRole("button", { name: "Project", exact: true }),
  );
  await expect(headers).toHaveText([
    "Project number",
    "Category",
    "Project",
    ...defaults.slice(3),
  ]);
  await category.press("Alt+ArrowLeft");
  const order = ["Category", "Project number", "Project", ...defaults.slice(3)];
  await expect(headers).toHaveText(order);
  await expect(page.getByLabel("Workspace sort order")).toHaveValue(
    "modified_desc",
  );
  await page.reload();
  await expect(headers).toHaveText(order);
  await expect(divider).toHaveAttribute("aria-valuenow", String(width));
  expect((await column.boundingBox()).width).toBe(width);
  const bench = table.getByRole("row").filter({ hasText: "Bench frame" });
  await expect(bench.getByRole("cell").first()).toHaveText("Major Projects");
  await expect(bench.getByRole("cell").nth(1)).toHaveText("P1002");
  await divider.dblclick();
  expect((await column.boundingBox()).width).toBeLessThan(width);
  await category.click();
  await expect(column).toHaveAttribute("aria-sort", "ascending");
  await page.getByRole("button", { name: "Columns", exact: true }).click();
  const options = page.getByRole("group", { name: "Show columns" });
  await options.getByRole("button", { name: "Fit all" }).click();
  const clipped = await table
    .locator("thead th button span, tbody td, tbody .project-catalog-link")
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.textContent),
    );
  expect(clipped).toEqual([]);
  await options.getByRole("button", { name: "Restore defaults" }).click();
  await expect(headers).toHaveText(defaults);
  await expect(divider).toHaveAttribute("aria-valuenow", String(before));
});

async function expectClearOfPreview(control) {
  // A percentage-sized preview can put the clipping edge between pixels.
  const { width } = await control.boundingBox();
  await expect(control).toBeInViewport({ ratio: 1 - 0.5 / width });
}

test("Projects keeps the drop marker and moved column clear of the preview", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1110, height: 840 });
  await page.goto("/project.html");
  const table = page.getByRole("table", { name: "Assembly workspaces" });
  await expect(page.getByLabel("Workspace preview")).toBeVisible();
  await page.getByRole("button", { name: "Columns", exact: true }).click();
  const options = page.getByRole("group", { name: "Show columns" });
  for (const name of ["Owner", "Part prefix", "Description"])
    await options.getByRole("checkbox", { name, exact: true }).check();
  await options.getByRole("button", { name: "Fit all" }).click();
  await options.getByRole("button", { name: "Done" }).click();

  // Leave the destination partially visible without entering the edge-scroll zone.
  const target = table.getByRole("columnheader", { name: "Description" });
  const right = await target.evaluate((th) => {
    const list = th.closest(".project-catalog-list");
    const edge =
      list.getBoundingClientRect().left + list.clientLeft + list.clientWidth;
    list.scrollLeft += th.getBoundingClientRect().right - edge - 40;
    return edge;
  });
  const project = table.getByRole("button", { name: "Project", exact: true });
  await expect(target).not.toBeInViewport({ ratio: 1 });
  const box = await project.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(right - 40, y, { steps: 5 });
  await expect(target).toHaveClass(/catalog-drop-after/);
  await expectClearOfPreview(target);
  await page.mouse.up();
  await expect(table.getByRole("columnheader")).toHaveText([
    "Project number",
    "Owner",
    "Category",
    "Part prefix",
    "Description",
    "Project",
    ...defaults.slice(3),
  ]);
  await expectClearOfPreview(
    table.getByRole("separator", { name: "Resize Project column" }),
  );
});

test("Projects keeps the last divider accessible when resizing beside the preview", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto("/project.html");
  const table = page.getByRole("table", { name: "Assembly workspaces" });
  const project = table.getByRole("separator", {
    name: "Resize Project column",
  });
  const last = table.getByRole("separator", { name: "Resize Part qty column" });
  await expect(page.getByLabel("Workspace preview")).toBeVisible();
  async function dragRight(divider) {
    const box = await divider.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y, { steps: 5 });
  }
  const before = Number(await project.getAttribute("aria-valuenow"));
  await dragRight(project);
  await page.mouse.up();
  await expect(project).toHaveAttribute("aria-valuenow", String(before + 80));
  await expectClearOfPreview(last);
  await dragRight(last);
  await expectClearOfPreview(last);
  await page.mouse.up();
  await expectClearOfPreview(last);
});

test("Projects keeps a usable link across views and stores its fields separately from Parts", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await setup({ request, context, baseURL });
  await page.goto("/project.html");
  const panel = page.locator("[data-project-catalog]");
  const table = panel.getByRole("table", { name: "Assembly workspaces" });
  const view = panel.getByLabel("Workspace view");
  const options = panel.getByRole("group", { name: "Show columns" });
  const field = (name) => options.getByRole("checkbox", { name, exact: true });
  const columns = panel.getByRole("button", { name: "Columns", exact: true });
  await columns.click();
  await field("Owner").check();
  await field("Unique parts").check();
  await field("Part prefix").check();
  await field("Description").check();
  const bench = table.getByRole("row").filter({ hasText: "P1002" });
  const cell = (key) => bench.locator('td[data-field="' + key + '"]');
  await expect(cell("part_qty")).toHaveText("8");
  await expect(cell("unique_parts")).toHaveText("1");
  await expect(cell("prefix")).not.toHaveText("—");
  await expect(cell("description")).toHaveText("—");
  await expect(cell("owner_name")).toHaveText("Ryan");
  await expect(cell("name")).not.toContainText("Ryan");
  await field("Size").uncheck();
  await field("Project").uncheck();
  await expect(field("Project number")).toBeDisabled();
  await options.getByRole("button", { name: "Done" }).click();
  await expect(options).toBeHidden();
  await expect(table.getByRole("columnheader")).toContainText(["Owner"]);
  await expect(
    table.getByRole("button", { name: /^(Project|Size)$/ }),
  ).toHaveCount(0);
  await view.selectOption("tiles");
  const tile = panel.getByRole("article").filter({ hasText: "P1002" });
  await expect(tile).toContainText("Ryan");
  await expect(tile).not.toContainText("Size");
  await view.selectOption("list");
  await page.goto("/items.html");
  await expect(
    page.getByRole("separator", { name: "Resize Name column" }),
  ).toBeVisible();
  await page.goto("/project.html");
  await expect(view).toHaveValue("list");
  await expect(
    table.getByRole("button", { name: /^(Project|Size)$/ }),
  ).toHaveCount(0);
  await expect(table.getByRole("columnheader")).toContainText(["Owner"]);
  await page.setViewportSize({ width: 390, height: 860 });
  await columns.click();
  await field("Owner").uncheck();
  await expect(table).not.toContainText("Ryan");
  await field("Project").check();
  await field("Project number").uncheck();
  await expect(field("Project")).toBeDisabled();
  await field("Project number").press("Escape");
  await expect(columns).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await table
    .getByRole("button", { name: "Open P1002 — Bench frame", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "P1002 — Bench frame", exact: true }),
  ).toBeVisible();
});
