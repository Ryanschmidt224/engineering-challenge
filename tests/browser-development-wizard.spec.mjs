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
  await field("Collection name").fill("Fixture concept");
  await dialog("Next");
  await expect(field("Prefix")).toHaveValue("DevAA");
  await expect(field("Name DevAA - 101")).toBeVisible();
  await field("Prefix").fill("hp");
  await field("Parts to reserve").fill("3");
  await field("Assemblies to reserve").fill("1");
  await field("Name HP - 001").fill("Fixture");
  await field("Name HP - 100").fill("Housing");
  await field("Name HP - 101").fill("Cam");
  const auto = field("Automatically create SOLIDWORKS files");
  await expect(auto).not.toBeChecked();
  await auto.check();
  await expect(dlg).toContainText("HP - 100 - Housing.SLDPRT");
  await expect(dlg).toContainText("HP - 001 - Fixture.SLDASM");
  await field("HP - 101 - Cam.SLDPRT").uncheck();
  await expect(dlg).toContainText("2 of 3 selected");
  await page.screenshot({ path: info.outputPath("reserve.png") });
  await dialog("Next");
  await expect(dlg).not.toContainText("SOLIDWORKS");
  await expect(dlg.getByRole("searchbox")).toHaveCount(0);
  await dialog("Add existing parts");
  await expect(dlg.getByRole("searchbox")).toBeVisible();
  await dialog("Hide list");
  await dialog("Back");
  await expect(field("Name HP - 001")).toHaveValue("Fixture");
  await expect(field("HP - 101 - Cam.SLDPRT")).not.toBeChecked();
  await auto.uncheck();
  await dialog("Next");
  await dialog("Create collection");
  await expect(part("HP - 001")).toContainText("Fixture");
  await expect(part("HP - 102")).toContainText("Reserved");
  const toolbar = page.locator(".ui-directory-toolbar");
  await expect(toolbar).toContainText("4 parts");
  const pin = button(toolbar, "Pin Fixture concept");
  await button(toolbar, "Unpin Fixture concept").click();
  await pin.click();
  await expect(button(toolbar, "Unpin Fixture concept")).toBeVisible();
  await page.reload();
  await expect(button(toolbar, "Unpin Fixture concept")).toBeVisible();
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await click("Manage developments");
  await dialog("Rename");
  await field("Name").fill("Fixture concept 2");
  await dialog("Save");
  await expect(toolbar).toContainText("Fixture concept 2");
  await expect(toolbar.locator("#dw-add + #items-criteria")).toBeVisible();
  await click("Add parts");
  await click("Reserve more parts");
  await expect(field("Name HP - 103")).toBeVisible();
  await field("Assemblies to reserve").fill("1");
  await expect(field("Name HP - 002")).toBeVisible();
  await dialog("Cancel");
  await expect(part("HP - 002")).toHaveCount(0);
  const all = page.getByLabel("Select all filtered parts");
  const selected = page.locator(".bulk-owners");
  const box = (n) => part(n).getByRole("checkbox");
  await box("HP - 100").check();
  await expect(all).toHaveJSProperty("indeterminate", true);
  await click("Select parts");
  await page.getByRole("menuitem", { name: "Invert selection" }).click();
  await expect(selected).toContainText("3 selected");
  await expect(box("HP - 100")).not.toBeChecked();
  await all.check();
  await expect(selected).toContainText("4 selected");
  const search = toolbar.getByRole("searchbox");
  await search.fill("HP - 101");
  await expect(selected).toContainText("1 selected");
  await search.clear();
  await expect(all).toHaveJSProperty("indeterminate", true);
  await button(selected, "Edit names").click();
  await expect(field("Name HP - 101")).toBeVisible();
  await expect(field("Name HP - 100")).toHaveCount(0);
  await dialog("Cancel");
  await button(selected, "SolidWorks preview").click();
  await expect(dlg).toContainText("HP - 101");
  await expect(dlg).not.toContainText("HP - 100");
  await dialog("Close");
  await button(selected, "Done").click();
  await expect(selected).toBeHidden();
  await switcher(page).click();
  await click("Edit names");
  await field("Name HP - 101").fill("Cam plate");
  await dialog("Save names");
  await expect(part("HP - 101")).toContainText("X2");
  await switcher(page).click();
  await click("SolidWorks preview");
  await expect(dlg).toContainText("No files are created");
  await expect(button(dlg, "Create SOLIDWORKS files")).toBeDisabled();
  await field("Create HP - 001 - Fixture.SLDASM").check();
  await expect(button(dlg, "Create SOLIDWORKS files")).toBeEnabled();
  await dialog("Close");
  await part("HP - 100")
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
  await field("Action HP - 101").selectOption("copy");
  await field("Action HP - 102").selectOption("omit");
  await dialog("Next");
  await expect(dlg).toContainText("HP - 103-Dev");
  await page.screenshot({ path: info.outputPath("restart.png") });
  await dialog("Scrap Dev 1 & start Dev 2");
  await expect(part("HP - 103")).toHaveCount(1);
  await page.reload();
  const rev = page.getByLabel("Development revision", { exact: true });
  await expect(rev).toHaveValue("2");
  await expect(
    page.getByRole("button", { name: /^Switch collection,/ }),
  ).toContainText("Fixture concept");
  await page.screenshot({ path: info.outputPath("design.png") });
  await expect(rev).toBeVisible();
  await rev.selectOption("1");
  await expect(all).toBeHidden();
  await expect(page.getByText("Reduce play")).toBeVisible();
  await expect(button(page, "Reserve more parts")).toHaveCount(0);
  await expect(part("HP - 102")).toContainText("Reserved");
  await switcher(page).click();
  await click("Start from Dev 1");
  await dialog("Next");
  await dialog("Next");
  await dialog("Next");
  await dialog("Scrap Dev 2 & start Dev 3");
  await expect(rev).toHaveValue("3");
  await expect(part("HP - 102")).toContainText("Reserved");
  await part("HP - 102").getByRole("link", { name: "HP - 102-Dev" }).click();
  await field("Name").fill("Jaw");
  await dialog("Save");
  await expect(part("HP - 102")).toContainText("X1");
  await box("HP - 102").check();
  await button(selected, "Release selected parts").click();
  await expect(dlg.getByRole("checkbox")).toHaveCount(1);
  await expect(dlg.getByRole("checkbox", { name: /Jaw/ })).toBeChecked();
  await dialog("Cancel");
  await button(selected, "Done").click();
  await switcher(page).click();
  await click("Release selected parts");
  await dlg.getByRole("checkbox", { name: /Jaw/ }).check();
  await dialog("Release selected");
  await expect(part("HP - 102").locator('[data-field="revision"]')).toHaveText(
    "A",
  );
  await expect(part("HP - 102").locator(".part-dev-mark")).toHaveCount(0);
  await expect(
    part("HP - 100").locator('[data-field="revision"]'),
  ).toContainText("X1");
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
