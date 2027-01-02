import { expect, test } from "@playwright/test";
const switcher = (page) =>
  page.getByRole("button", { name: "More", exact: true });
async function create(page, name = "New standalone part") {
  if (name === "New component") {
    await page.getByRole("button", { name: "Add parts", exact: true }).click();
    await page.getByRole("button", { name, exact: true }).click();
    return;
  }
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await page
    .getByRole("group", { name: "Choose collection" })
    .getByRole("button", { name, exact: true })
    .click();
}
const rowFor = (page, n) =>
  page.locator("#items-list tr").filter({ hasText: n });
test("Prototype work follows the operator and stays in its build queue", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (label) =>
    page
      .getByRole("button", { name: label, exact: true })
      .click({ timeout: 5000 });
  await page.goto("/items.html?view=development");
  await create(page);
  await page.getByLabel("Part Name (Specific)").fill("Gauge");
  await click("Create part");
  await create(page, "New component");
  await page
    .getByRole("dialog")
    .getByLabel("Part Name (Specific)", { exact: true })
    .fill("Guide");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Auto assign part number").uncheck();
  await dialog.getByLabel("Part number", { exact: true }).fill("HP103");
  await expect(dialog).toContainText("HP103-Dev · Rev X1");
  await click("Create part");
  const guide = rowFor(page, "HP103-Dev");
  await expect(guide.locator('[data-field="revision"]')).toContainText("X1");
  await expect(
    guide.locator('[data-field="number"] .part-dev-mark'),
  ).toHaveText("-Dev");
  await expect(page.locator("#items-head th")).toHaveText([
    "Part number",
    "Name",
    "Type",
    "Latest rev",
    "Material",
    "Where used",
  ]);
  for (const name of ["Guide", "Gauge"]) {
    await page
      .locator("#items-list tr")
      .filter({ has: page.getByRole("link", { name, exact: true }) })
      .getByRole("button", { name: /Actions for/ })
      .click();
    await page
      .getByRole("menuitem", { name: "+ Prototype order", exact: true })
      .click();
    await click("Create order");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await guide.getByRole("link", { name: "HP103-Dev" }).click();
  await dialog.getByLabel("Material").fill("Ceramic");
  await click("Save");
  await expect(guide.locator('[data-field="revision"]')).toContainText("X2");
  await expect(guide.locator('[data-field="material"]')).toHaveText("Ceramic");
  await page.goto("/items.html");
  await expect(page.locator('#items-head [data-field="material"]')).toHaveCount(
    0,
  );
  await expect(guide.locator(".part-dev-mark")).toBeVisible();
  const hide = page.getByRole("checkbox", { name: "Hide development parts" });
  const search = page.getByRole("searchbox", { name: "Search parts" });
  await expect(hide).not.toBeChecked();
  await hide.check();
  await expect(page.locator("#items-list .part-dev-mark")).toHaveCount(0);
  await page.reload();
  await expect(hide).toBeChecked();
  await expect(guide).toHaveCount(0);
  await search.fill("Guide");
  await expect(guide).toBeVisible();
  await expect(hide).toBeChecked();
  await search.fill("   ");
  await expect(guide).toHaveCount(0);
  await hide.uncheck();
  await expect(guide).toBeVisible();
  await hide.check();
  await search.fill("HP103");
  await expect(guide).toBeVisible();
  await search.clear();
  await expect(guide).toHaveCount(0);
  await search.fill("HP103");
  await expect(page.locator("#items-list tr")).toHaveCount(1);
  await guide.locator(".part-dev-mark").click();
  await expect(dialog.getByLabel("Material")).toHaveValue("Ceramic");
  await expect(hide).toBeHidden();
  await click("Cancel");
  await page.goto("/inventory.html#manufacturing");
  await expect(page.locator(".dev-row")).toContainText("Guide");
  await expect(page.locator(".dev-row")).toContainText("HP103-Dev · Rev X1");
  await click("PT-0001");
  await page.getByRole("dialog").getByLabel("Status").selectOption("On hold");
  await click("Save");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".dev-list .dev-row")).toContainText("On hold");
  await page.goto("/inventory.html?line=assemble#manufacturing");
  await expect(page.locator(".dev-row")).toContainText("Gauge");
  await page.goto("/tasks.html?view=tasks");
  await expect(page.locator(".dev-tag")).toHaveCount(2);
  await page.goto("/items.html?view=development");
  await switcher(page).click();
  await click("Release design");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Release design", exact: true })
    .click();
  await expect(page.locator("#items-list .part-dev-mark")).toHaveCount(0);
  await switcher(page).click();
  await expect(page.getByText("✓ Current design released")).toBeVisible();
  await expect(
    rowFor(page, "HP103").locator('[data-field="revision"]'),
  ).toContainText("A");
  await page.goto("/items.html");
  await expect(hide).toBeChecked();
  await expect(rowFor(page, "HP103")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a single development part uses the normal setup and keeps its number on release", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const manual = async (n) => {
    await create(page);
    await dialog.getByLabel("Part Name (Specific)").fill("Jaw guide");
    await dialog.getByLabel("Part Name (Generic)").fill("Guide");
    await dialog.getByLabel("Auto assign part number").uncheck();
    await dialog.getByLabel("Part number", { exact: true }).fill(n);
    await button(dialog, "Create part").click();
  };
  await page.goto("/items.html?view=development");
  await manual("HP100");
  await expect(
    rowFor(page, "HP100-Dev").locator('[data-field="revision"]'),
  ).toContainText("X1");
  await manual("hp0100");
  await expect(dialog.getByRole("alert")).toContainText("already reserved");
  await expect(button(dialog, "Use HP101")).toBeVisible();
  await button(dialog, "Cancel").click();
  await page.reload();
  await switcher(page).click();
  await button(page, "Release design").click();
  await button(dialog, "Release design").click();
  await expect(
    rowFor(page, "HP100").locator('[data-field="revision"]'),
  ).toContainText("A");
  await expect(page.locator("#items-list .part-dev-mark")).toHaveCount(0);
  await switcher(page).click();
  await expect(page.getByText("✓ Current design released")).toBeVisible();
});
