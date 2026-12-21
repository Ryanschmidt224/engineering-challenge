import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import { expect, test } from "@playwright/test";

test("project directory previews, groups and filters saved categories while keeping project names directly accessible", async ({
  page,
  request,
  context,
  baseURL,
}) => {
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
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto("/project.html");
  const panel = page.locator("[data-project-catalog]");
  const table = panel.getByRole("table", { name: "Projects" });
  const preview = panel.getByLabel("Project preview");
  const filter = panel.getByLabel("Filter projects by category");
  const thumbnails = panel.getByLabel("Thumbnails");
  const rows = table.locator("tbody tr.ui-project-card");
  const byTitle = (title) =>
    panel.getByRole("button", { name: title, exact: true });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Project number",
    "Project",
    "Category",
    "Date modified",
    "Date created",
    "Size",
    "Part qty",
  ]);
  const numbers = rows.locator("td:first-child");
  const numberHeader = table.getByRole("columnheader").first();
  const view = panel.getByLabel("Project view");
  const pane = panel.getByRole("checkbox", { name: "Preview pane" });
  await expect(pane).toBeChecked();
  const controls = [
    byTitle("New project"),
    panel.getByLabel("Search projects"),
    filter,
    panel.getByLabel("Filter projects by owner"),
    panel.getByLabel("Project sort order"),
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
  await expect(panel.getByLabel("Project sort order")).toHaveValue(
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
      .getByRole("button", { name: "All projects", exact: true })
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
  await byTitle("Show all projects").click();
  await panel.getByLabel("Group by category").check();
  const group = byTitle("Simple Stuff · 1 project · 2 parts");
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
    .getByRole("button", { name: "Project settings", exact: true })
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
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await filter.selectOption("Major Projects");
  await expect(rows).toHaveCount(2);
});
