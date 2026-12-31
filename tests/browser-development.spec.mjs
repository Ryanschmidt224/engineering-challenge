import { expect, test } from "@playwright/test";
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
  await click("+ New part");
  await page.getByLabel("Part Name (Specific)").fill("Gauge");
  await click("Create item");
  await click("+ New component");
  await page
    .getByRole("dialog")
    .getByLabel("Part Name (Specific)", { exact: true })
    .fill("Guide");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Auto assign part number").uncheck();
  await dialog.getByLabel("Part number", { exact: true }).fill("HP103");
  await expect(dialog).toContainText("HP103-Dev · Rev X1");
  await click("Create item");
  await expect(page.locator(".dev-list").first()).toContainText(
    "HP103-Dev · Rev X1",
  );
  for (const part of ["Guide", "Gauge"]) {
    await page
      .locator(".dev-row")
      .filter({ hasText: part })
      .getByText("+ Prototype order")
      .click({ timeout: 5000 });
    await click("Create order");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page
    .locator(".dev-row")
    .filter({ hasText: "HP103-Dev" })
    .filter({ has: page.getByText("Edit", { exact: true }) })
    .getByText("Edit")
    .click();
  await dialog.getByLabel("Material").fill("Ceramic");
  await click("Save");
  await expect(page.locator(".dev-list").first()).toContainText(
    "HP103-Dev · Rev X2",
  );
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
  await click("Release design");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Release design", exact: true })
    .click();
  await expect(page.getByText("✓ Current design released")).toBeVisible();
  await expect(page.locator(".dev-list").first()).toContainText(
    "HP103 · Rev A",
  );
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
    await button(page, "+ New part").click();
    await dialog.getByLabel("Part Name (Specific)").fill("Jaw guide");
    await dialog.getByLabel("Part Name (Generic)").fill("Guide");
    await dialog.getByLabel("Auto assign part number").uncheck();
    await dialog.getByLabel("Part number", { exact: true }).fill(n);
    await button(dialog, "Create item").click();
  };
  await page.goto("/items.html?view=development");
  await manual("HP100");
  await expect(page.locator(".dev-list").first()).toContainText(
    "HP100-Dev · Rev X1",
  );
  await manual("hp0100");
  await expect(dialog.getByRole("alert")).toContainText("already reserved");
  await expect(button(dialog, "Use HP101")).toBeVisible();
  await button(dialog, "Cancel").click();
  await page.reload();
  await button(page, "Release design").click();
  await button(dialog, "Release design").click();
  await expect(page.locator(".dev-list").first()).toContainText(
    "HP100 · Rev A",
  );
  await expect(page.getByText("✓ Current design released")).toBeVisible();
});
