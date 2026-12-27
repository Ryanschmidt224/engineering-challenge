import { test, expect } from "@playwright/test";
import { setupConfiguration } from "./helpers/configuration.mjs";
const find = (page, label) => page.getByLabel(label, { exact: true });
const press = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
const visit = (page, name) =>
  page.getByRole("link", { name, exact: true }).click();
const list = "/inventory.html?setup=all#quotes";
const allow = "Allow A102 · Large machine with B101 · Standard computer";
test("Offer selected collection members, maintain compatibility and archive without changing stock", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { rule, read } = await setupConfiguration({
    page,
    context,
    request,
    baseURL,
  });
  await page.goto(list);
  await visit(page, "New configuration");
  await find(page, "Sales part number").fill(rule.number);
  await find(page, "Name").fill(rule.name);
  await find(page, "Base price ($)").fill("12000");
  await find(page, "Systems per batch").fill("2");
  await find(page, "Standard").fill("2");
  await find(page, "Priority 1").fill("1");
  await find(page, "Priority 2").fill("1");
  await find(page, "Filler").fill("4");
  await find(page, "Source collection").selectOption("machines");
  await find(page, "Group name").fill("Machine");
  await find(page, "Offer A101 · Standard machine").check();
  await find(page, "Offer A102 · Large machine").check();
  await find(page, "Price adjustment for A102 · Large machine").fill("4000");
  await press(page, "Add group");
  await find(page, "Source collection").nth(1).selectOption("computers");
  await find(page, "Group name").nth(1).fill("Computer");
  await find(page, "Offer B101 · Standard computer").check();
  await find(page, "Offer B102 · Industrial computer").check();
  await find(page, "Price adjustment for B102 · Industrial computer").fill(
    "800",
  );
  await find(page, allow).uncheck();
  await press(page, "Save configuration");
  await expect(
    page.getByRole("heading", { name: /C0342 · Rev A/ }),
  ).toBeVisible();
  expect((await read()).configurations[0]).toMatchObject(rule);
  await visit(page, "Edit setup");
  await expect(find(page, allow)).not.toBeChecked();
  await find(page, "Sold as").selectOption("Kit");
  await find(page, "Qty per system for A102 · Large machine").fill("2");
  await press(page, "Save configuration");
  await expect(
    page.getByRole("heading", { name: /C0342 · Rev B/ }),
  ).toBeVisible();
  const updated = await read();
  expect(updated.configurations[0].kind).toBe("Kit");
  expect(updated.configurations[0].groups[0].options[1].quantity).toBe(2);
  await page.getByText("Archive", { exact: true }).click();
  await press(page, "Archive C0342");
  await page.getByText("Archived configurations", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Configure", exact: true }),
  ).toHaveCount(0);
  await visit(page, "Review and restore");
  await press(page, "Restore configuration");
  await expect(
    page.getByRole("link", { name: "Configure", exact: true }),
  ).toBeVisible();
  const after = await read();
  expect(after.items.map((i) => i.onHand)).toEqual([2, 1, 4, 0]);
  expect(after.configurations).toHaveLength(1);
  expect(after.configurations[0].archived).toBe(false);
});
test("A narrow screen keeps compatibility local and invalid saved builds require review", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { rule, items, post, read } = await setupConfiguration({
    page,
    context,
    request,
    baseURL,
  });
  const presets = [
    { name: "Field set", selection: [items[0].id, items[2].id] },
  ];
  await post({
    action: "saveConfiguration",
    configuration: { ...rule, presets },
  });
  await page.setViewportSize({ width: 360, height: 810 });
  await page.goto(list);
  await visit(page, "Edit setup");
  await expect(find(page, "Build name")).toHaveValue("Field set");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await find(page, "Offer A101 · Standard machine").uncheck();
  await expect(page.getByText(/Restore these options or remove/)).toBeVisible();
  await press(page, "Save configuration");
  expect((await read()).configurations[0].presets).toEqual(presets);
  await find(page, "Offer A101 · Standard machine").check();
  await expect(page.getByText(/Restore these options or remove/)).toHaveCount(
    0,
  );
  await find(page, "Build name").fill("Shop set");
  await press(page, "Save configuration");
  await expect(
    page.getByRole("link", { name: "Configure", exact: true }),
  ).toBeVisible();
  expect((await read()).configurations[0].presets[0].name).toBe("Shop set");
});
test("Required and optional groups can draw different parts from the same collection", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { rule, items, post, read } = await setupConfiguration({
    page,
    context,
    request,
    baseURL,
  });
  const { configurationId } = await post({
    action: "saveConfiguration",
    configuration: rule,
  });
  await page.goto("/inventory.html?setup=" + configurationId + "#quotes");
  const large = "Offer A102 · Large machine";
  await find(page, large).uncheck();
  await find(page, large).check();
  await expect(find(page, allow)).not.toBeChecked();
  await expect(
    find(page, "Price adjustment for A102 · Large machine"),
  ).toHaveValue("4000");
  await find(page, "Offer B102 · Industrial computer").uncheck();
  await find(page, "Selection").nth(1).selectOption("required");
  await page
    .getByRole("button", {
      name: "Allow A102 · Large machine × B101 · Standard computer",
    })
    .click();
  await press(page, "Add group");
  await find(page, "Source collection").nth(2).selectOption("computers");
  await find(page, "Group name").nth(2).fill("Backup computer");
  await find(page, "Selection").nth(2).selectOption("optional");
  await expect(
    find(page, "Offer B101 · Standard computer").nth(1),
  ).toBeDisabled();
  await find(page, "Offer B102 · Industrial computer").nth(1).check();
  await press(page, "Save configuration");
  await expect(
    page.getByRole("link", { name: "Configure", exact: true }),
  ).toBeVisible();
  const updated = (await read()).configurations[0];
  expect(updated.groups.map((g) => g.mode)).toEqual([
    "one",
    "required",
    "optional",
  ]);
  expect(updated.groups[2].options[0].stockId).toEqual(items[3].id);
  expect(updated.blocked).toEqual([]);
});
