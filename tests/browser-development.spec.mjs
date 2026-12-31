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
  await click("+ New design");
  await page.getByLabel("Assembly name").fill("Gauge");
  await click("Create");
  await click("+ New component");
  await page
    .getByRole("dialog")
    .getByLabel("Name", { exact: true })
    .fill("Guide");
  await click("Save");
  for (const part of ["Guide", "Gauge"]) {
    await page
      .locator(".dev-row")
      .filter({ hasText: part })
      .getByText("+ Prototype order")
      .click({ timeout: 5000 });
    await click("Create order");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.goto("/inventory.html#manufacturing");
  await expect(page.locator(".dev-row")).toContainText("Guide");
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
  expect(errors).toEqual([]);
});
