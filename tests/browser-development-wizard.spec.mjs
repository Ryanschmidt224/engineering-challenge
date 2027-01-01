import { expect, test } from "@playwright/test";

async function create(page, name = "New standalone part") {
  await page.getByRole("button", { name: "New part", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
const switcher = (page) => page.locator(".dw-switch > button");
const rowFor = (page, n) =>
  page.locator("#items-list tr").filter({ hasText: n });
test("full-width wizard: reserve, restart, restore, preview CAD and release just one part", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  test.setTimeout(75000);
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  const button = (where, label) =>
    where.getByRole("button", { name: label, exact: true });
  const dlg = page.getByRole("dialog");
  const click = (label) => button(page, label).click({ timeout: 7000 });
  const dialog = (label) => button(dlg, label).click({ timeout: 7000 });
  const field = (name) => dlg.getByLabel(name, { exact: true });
  const part = (n) => rowFor(page, n);
  await page.goto("/items.html?view=development");
  await create(page, "New development");
  await field("Development name").fill("Fixture concept");
  await field("Part prefix").fill("hp");
  await field("Parts to reserve").fill("3");
  await dialog("Next");
  await field("Name HP100").fill("Housing");
  await field("Name HP101").fill("Cam");
  await expect(dlg).toContainText("HP100-Dev - Housing.SLDPRT");
  await page.screenshot({ path: info.outputPath("reserve.png") });
  await dialog("Create collection");
  await expect(part("HP102")).toContainText("Reserved");
  await switcher(page).click();
  await click("Edit names");
  await field("Name HP101").fill("Cam plate");
  await dialog("Save names");
  await expect(part("HP101")).toContainText("X2");
  await switcher(page).click();
  await click("SolidWorks preview");
  await expect(dlg).toContainText("No files are created");
  await dialog("Close");
  await part("HP100")
    .getByRole("button", { name: /Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "+ Prototype order" }).click();
  await dialog("Create order");
  await expect(dlg).toHaveCount(0);
  await switcher(page).click();
  await click("New development revision");
  await field("Why start over?").fill("Reduce play");
  await dialog("Next");
  await field("New approach").fill("New fit");
  await dialog("Next");
  await field("Action HP101").selectOption("copy");
  await field("Action HP102").selectOption("omit");
  await dialog("Next");
  await expect(dlg).toContainText("HP103-Dev");
  await page.screenshot({ path: info.outputPath("restart.png") });
  await dialog("Scrap Dev 1 & start Dev 2");
  await expect(part("HP103")).toHaveCount(1);
  await page.reload();
  const rev = page.getByLabel("Development revision", { exact: true });
  await expect(rev).toHaveValue("2");
  await expect(page.getByLabel("Design", { exact: true })).toContainText(
    "Fixture concept",
  );
  await page.screenshot({ path: info.outputPath("design.png") });
  await switcher(page).click();
  await rev.selectOption("1");
  await expect(page.getByText("Reduce play")).toBeVisible();
  await expect(button(page, "Reserve more parts")).toHaveCount(0);
  await expect(part("HP102")).toContainText("Reserved");
  await switcher(page).click();
  await click("Start from Dev 1");
  await dialog("Next");
  await dialog("Next");
  await dialog("Next");
  await dialog("Scrap Dev 2 & start Dev 3");
  await expect(rev).toHaveValue("3");
  await expect(part("HP102")).toContainText("Reserved");
  await part("HP102").getByRole("link", { name: "HP102-Dev" }).click();
  await field("Name").fill("Jaw");
  await dialog("Save");
  await expect(part("HP102")).toContainText("X1");
  await switcher(page).click();
  await click("Release selected…");
  await dlg.getByRole("checkbox", { name: /Jaw/ }).check();
  await dialog("Release selected");
  await expect(part("HP102").locator('[data-field="revision"]')).toHaveText(
    "A",
  );
  await expect(part("HP102").locator(".part-dev-mark")).toHaveCount(0);
  await expect(part("HP100").locator('[data-field="revision"]')).toContainText(
    "X1",
  );
  await switcher(page).click();
  await click("Development history");
  await expect(page.locator(".dw-table")).toContainText("Dev 3");
  await page.setViewportSize({ width: 375, height: 800 });
  await click("Design");
  await page.screenshot({ path: info.outputPath("phone.png"), fullPage: true });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(failures).toEqual([]);
});
