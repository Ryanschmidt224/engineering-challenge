import { test, expect } from "@playwright/test";

import { assemblyFixture as fixture } from "./helpers/assembly-config.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });

const fits = async (page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
const open = async (page, href) => {
  await page.goto(href);
  const panel = page.locator('[data-section="assembly-configurations"]');
  await panel.locator(":scope > summary").click();
  await button(panel, "Set up configurations").click();
  return panel;
};
async function addGroup(panel, name, labels, mode = "one") {
  const rules = panel.locator("details").first();
  await button(rules, "Add group").click();
  const group = rules.locator(".assembly-card").last();
  await field(group, "Group name").fill(name);
  await field(group, "Selection rule").selectOption(mode);
  for (const label of labels)
    await group.getByRole("checkbox", { name: label }).check();
}

test("set up assembly choices without stock, then switch only one occurrence by menu and the other by touch", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ context, request, baseURL });
  const operations = ["Assemble", "Extended travel inspection"].map(
    (title) => ({
      title,
      id: crypto.randomUUID(),
      source: "in-house",
      details: [],
    }),
  );
  await f.patch("/items/" + f.actuator.itemId + "/manufacturing", {
    occurrenceId: f.actuator.occurrenceId,
    plan: {
      workOrders: true,
      operations,
      builds: [],
      rate: 75,
      quantity: null,
    },
  });
  const panel = await open(page, await f.href(f.actuator));
  await addGroup(panel, "Stroke", [/Short rail/, /Long rail/]);
  await addGroup(panel, "Extras", [/Cover/], "optional");
  await button(panel, "Block pair").click();
  await field(panel, "Extended travel inspection").uncheck();
  await field(panel, "Configuration name").fill("100 mm");
  await button(panel, "Assign number").click();
  await expect(field(panel, "Part number (optional)")).toHaveValue("A100-01");
  await button(panel, "Copy configuration").click();
  await field(panel, "Extended travel inspection").check();
  await field(panel, "Configuration name").fill("250 mm");
  await button(panel, "Assign number").click();
  await expect(field(panel, "Part number (optional)")).toHaveValue("A100-02");
  const extras = panel.getByRole("group", { name: "Extras" });
  await extras.getByRole("checkbox", { name: /Cover/ }).check();
  await expect(panel).toContainText("cannot be used together");
  await button(panel, "Save configurations").click();
  await expect(panel.getByRole("alert")).toContainText("incompatible");
  await panel.getByRole("radio", { name: /Long rail/ }).check();
  await panel.getByLabel(/Quantity for .*Long rail/).fill("2");
  await expect(panel).not.toContainText("cannot be used together");
  await panel.screenshot({ path: info.outputPath("setup.png") });
  await button(panel, "Save configurations").click();
  await expect(button(panel, "Edit configurations")).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Quote configuration" }),
  ).toHaveCount(2);
  const published = (await f.state()).items.find(
    (i) => i.id === f.actuator.itemId,
  ).fields.assemblyConfig;
  expect(published.builds.map((b) => b.components.length)).toEqual([2, 3]);
  const built = (await f.state()).items;
  expect(
    published.builds.map((b) =>
      built
        .find((i) => i.id === b.itemId)
        .fields.manufacturing.operations.map((o) => o.title),
    ),
  ).toEqual([["Assemble"], ["Assemble", "Extended travel inspection"]]);
  const pageUrl = await f.href(f.unit);
  await page.goto(pageUrl);
  const tree = page.locator(".component-tree");
  const row = (id) => tree.locator('[data-component-id="' + id + '"]');
  const entry = (id) => row(id).locator("..");
  await row(f.actuator.occurrenceId).click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Select configuration", exact: true })
    .click();
  const pick = field(tree, "Configuration for this occurrence");
  await expect(pick).toHaveValue(published.builds[0].id);
  await button(tree, "Apply to this occurrence").click();
  await expect(tree).toContainText("A100-01");
  await expect(entry(f.second.occurrenceId)).toContainText("Long rail");
  await page.setViewportSize({ width: 360, height: 840 });
  await row(f.second.occurrenceId)
    .getByRole("button", { name: /Select configuration/ })
    .click();
  await pick.selectOption(published.builds[1].id);
  await fits(page);
  await button(tree, "Apply to this occurrence").click();
  await expect(tree).toContainText("A100-02");
  await page.reload();
  const first = tree.locator("li").filter({
    has: page
      .locator(":scope > .component-tree-line")
      .filter({ hasText: "A100-01" }),
  });
  await expect(first).toContainText("Short rail");
  await expect(first).not.toContainText("Long rail");
  await expect(
    first.getByRole("button", { name: /Move or edit .*Short rail/ }),
  ).toHaveCount(0);
  const second = tree.locator("li").filter({
    has: page
      .locator(":scope > .component-tree-line")
      .filter({ hasText: "A100-02" }),
  });
  await expect(second).toContainText("Long rail");
  await expect(second).not.toContainText("Short rail");
  await expect(second).toContainText("Cover");
  const final = await f.state();
  const rows = final.occurrences
    .filter((o) => !o.removed_at && o.parent_id === f.unit.occurrenceId)
    .sort((a, b) => a.sort_order - b.sort_order);
  expect(rows.map((o) => o.quantity)).toEqual([1, 2]);
  expect(rows.map((o) => o.item_id)).toEqual(
    published.builds.map((b) => b.itemId),
  );
  await fits(page);
  await tree.screenshot({ path: info.outputPath("selections.png") });
  // A swap between two numbered builds must remain local to the row.
  await second.getByRole("button", { name: /Select configuration/ }).click();
  await pick.selectOption(published.builds[0].id);
  await button(tree, "Apply to this occurrence").click();
  await expect(
    tree.locator(".component-tree-line").filter({ hasText: "A100-01" }),
  ).toHaveCount(2);
  await expect(tree).not.toContainText("Long rail");
});

test("a stockless plan can be numbered later, reused in a nested assembly and added through Parts", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ context, request, baseURL });
  await page.setViewportSize({ width: 375, height: 860 });
  const panel = await open(page, await f.href(f.actuator));
  await addGroup(panel, "Stroke", [/Short rail/, /Long rail/]);
  await fits(page);
  await button(panel, "Save configurations").click();
  await expect(panel).toContainText("Plan only");
  await button(panel, "Edit configurations").click();
  await button(panel, "Assign number").click();
  await button(panel, "Copy configuration").click();
  await panel.getByRole("radio", { name: /Long rail/ }).check();
  await field(panel, "Configuration name").fill("Extended");
  await button(panel, "Assign number").click();
  await button(panel, "Save configurations").click();
  await expect(
    panel.getByRole("link", { name: "A100-02", exact: true }),
  ).toBeVisible();
  const testRig = await f.add("Test stand", "TS200", null, true);
  await page.goto(await f.href(testRig));
  const components = page.locator('[data-section="components"]');
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await fits(page);
  await button(components, "Add component").click();
  const picker = page.getByRole("dialog", { name: "Add component" });
  await picker
    .getByRole("button", { name: /A100 - Actuator.*Configuration template/ })
    .click();
  await field(picker, "Configuration").selectOption({
    label: "A100-02 · Extended",
  });
  await button(picker, "Add to assembly").click();
  await expect(picker).toBeHidden();
  await expect(page.locator(".component-tree")).toContainText("Long rail");
  await expect(page.locator(".component-tree")).not.toContainText("Short rail");
  const parent = await open(page, await f.href(f.unit));
  const nested = parent.getByLabel(/Configuration for A100/);
  await expect(nested).toHaveCount(2);
  await nested.nth(1).selectOption({ label: "A100-02 · Extended" });
  await button(parent, "Assign number").click();
  await fits(page);
  await button(parent, "Save configurations").click();
  await expect(
    parent.getByRole("link", { name: "P150-01", exact: true }),
  ).toBeVisible();
  await parent.getByRole("link", { name: "P150-01", exact: true }).click();
  const tree = page.locator(".component-tree");
  await expect(tree).toContainText("A100-01");
  await expect(tree).toContainText("A100-02");
  await expect(button(page, "Add component")).toHaveCount(0);
  await expect(
    tree.getByRole("button", { name: /Select configuration/ }),
  ).toHaveCount(0);
  await fits(page);
});

test("Collections precedes the build log and keeps edits while switching tabs and screen sizes", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ context, request, baseURL });
  await page.goto(await f.href(f.actuator));
  const panel = page.locator('[data-section="collections-stock"]');
  const tabs = page.getByRole("tablist", { name: "Part sections" });
  const header = tabs.getByRole("tab", { name: "Collections", exact: true });
  const other = tabs.getByRole("tab", { name: "Components", exact: true });
  await expect(other).toHaveAttribute("aria-selected", "true");
  await expect(header.locator("xpath=following-sibling::*[1]")).toHaveText(
    "Build & test log",
  );
  for (const width of [1360, 360]) {
    await page.setViewportSize({ width, height: 860 });
    await header.click();
    await expect(header).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveCount(1);
    await expect(page.getByRole("tabpanel")).toContainText(
      "Manage collections",
    );
    await expect(field(panel, "Pinned")).toHaveCount(0);
    const stock = field(panel, "Common stock");
    await expect(stock).toBeVisible();
    if (width === 1360) {
      await stock.check();
      await header.press("ArrowRight");
      await expect(
        tabs.getByRole("tab", { name: "Build & test log" }),
      ).toBeFocused();
      await expect(panel).toBeHidden();
      await page.keyboard.press("ArrowLeft");
      await expect(stock).toBeChecked();
      await button(panel, "Save memberships").click();
      await expect(panel.getByRole("status")).toHaveText("Memberships saved.");
    } else {
      await expect(stock).toBeChecked();
    }
    await fits(page);
    await panel.screenshot({
      path: info.outputPath("membership-" + width + ".png"),
    });
    await other.click();
  }
});

test("both assembly views create the same steps without opening a second editor", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ context, request, baseURL });
  await page.setViewportSize({ width: 360, height: 840 });
  await page.goto(await f.href(f.actuator));
  const instructions = page.locator('[data-section="work-instructions"]');
  await page
    .getByRole("combobox", { name: "All part sections" })
    .selectOption({ label: "Assembly instructions" });
  await expect(page).toHaveURL(/partTab=work-instructions/);
  const first = button(instructions, "Create instructions");
  const more = button(instructions, "Add step");
  const editor = page.getByRole("dialog", { name: "Add step", exact: true });
  for (const view of ["Detailed", "Checklist"]) {
    await button(instructions, view).click();
    await expect(first).toHaveClass(/ui-button--primary/);
    await expect(instructions.locator(".wi-grid")).toHaveCount(0);
    await fits(page);
    await first.click();
    await expect(editor).toBeVisible();
    if (view === "Detailed") await button(editor, "Cancel").click();
  }
  await field(editor, "Title").fill("Locate the carrier");
  await button(editor, "Save step").click();
  await expect(editor).toBeHidden();
  await expect(button(instructions, "Checklist")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    instructions.getByRole("checkbox", {
      name: "Complete step: Locate the carrier",
    }),
  ).not.toBeChecked();
  await expect(first).toHaveCount(0);
  await expect(more).toBeVisible();
  await more.click();
  await field(editor, "Title").fill("Set the stop");
  await button(editor, "Save step").click();
  await expect(editor).toBeHidden();
  await expect(instructions).toContainText("0 / 2 complete");
  await button(instructions, "Detailed").click();
  await expect(more).toBeVisible();
  await expect(instructions.locator("[data-wi-step]")).toHaveCount(2);
  await fits(page);
});
