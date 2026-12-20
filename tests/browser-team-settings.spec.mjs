import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:4173";
const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
const row = (where, name) => where.getByRole("group", { name, exact: true });

test.beforeEach(async ({ page, context, request }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/website-settings.html#people");
});

test("people and vendors save independently of project owner choices", async ({
  page,
}) => {
  const people = page.locator("#people"),
    vendors = page.locator("#vendors"),
    dialog = page.getByRole("dialog"),
    name = dialog.getByLabel("Name", { exact: true }),
    myName = people.getByRole("combobox", { name: "My name", exact: true });
  await expect(row(people, "Ryan")).toContainText("You");
  await expect(button(row(people, "Ryan"), "Invite")).toHaveCount(0);
  await page.getByLabel("Owner 1", { exact: true }).fill("Unsubmitted change");
  await button(people, "Add person").click();
  await name.fill("Taylor");
  await name.press("Enter");
  await expect(row(people, "Taylor")).toBeVisible();
  await myName.selectOption({ label: "Taylor" });
  await expect(row(people, "Taylor")).toContainText("You");
  await expect(button(row(people, "Taylor"), "Archive")).toHaveCount(0);
  await myName.selectOption({ label: "Ryan" });
  await expect(row(people, "Ryan")).toContainText("You");
  await button(row(people, "Taylor"), "Rename").click();
  await name.fill("Taylor Walker");
  await button(dialog, "Save").click();
  await expect(row(people, "Taylor Walker")).toBeVisible();
  await expect(page.getByLabel("Owner 1", { exact: true })).toHaveValue(
    "Unsubmitted change",
  );
  await vendors.locator(":scope > summary").click();
  await button(vendors, "Add vendor").click();
  await name.fill("Outside Fabrication");
  await button(dialog, "Add vendor").click();
  const vendor = row(vendors, "Outside Fabrication");
  await expect(vendor).toBeVisible();
  await expect(button(vendor, "Invite")).toHaveCount(0);
  await expect(button(vendor, "Position")).toHaveCount(0);
  await expect(vendor.getByRole("link")).toHaveCount(0);
  await expect(row(people, "Outside Fabrication")).toHaveCount(0);
  await button(vendor, "Archive").click();
  await button(dialog, "Archive").click();
  await vendors.getByText("Archived (1)", { exact: true }).click();
  await button(vendor, "Restore").click();
  await expect(button(vendor, "Archive")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Owner 1", { exact: true })).toHaveValue("Ryan");
  await expect(row(people, "Taylor Walker")).toBeVisible();
});

test("invitation link appears once inside the owner dialog and can be replaced or revoked", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  await page.setViewportSize({ width: 320, height: 700 });
  const dialog = page.getByRole("dialog"),
    person = row(page.locator("#people"), "Wes"),
    email = "wes@example.test",
    input = dialog.getByLabel("Invitation link"),
    fits = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
  await button(person, "Invite").click();
  await dialog.getByLabel("Email").fill(email);
  await button(dialog, "Create link").click();
  await expect(input).toBeVisible();
  await expect(input).not.toBeEditable();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  const url = await input.inputValue();
  expect(new URL(url).origin).toBe(origin);
  await button(dialog, "Copy link").click();
  await expect(dialog).toContainText("Link copied.");
  expect(
    await page.evaluate(
      async (value) => (await navigator.clipboard.readText()) === value,
      url,
    ),
  ).toBe(true);
  await button(dialog, "Done").click();
  await expect(page.getByLabel("Invitation link")).toHaveCount(0);
  await expect(person).toContainText(email);
  await expect(
    page.locator("#people option", { hasText: "Wes" }),
  ).toBeDisabled();
  expect(await fits()).toBe(true);
  expect(
    await page.evaluate(
      (value) => JSON.stringify([localStorage, sessionStorage]).includes(value),
      url,
    ),
  ).toBe(false);
  await button(person, "Reset access").click();
  await expect(dialog.getByLabel("Email")).toHaveValue(email);
  await button(dialog, "Create link").click();
  expect((await input.inputValue()) !== url).toBe(true);
  await button(dialog, "Done").click();
  await button(person, "Revoke").click();
  await button(dialog, "Revoke").click();
  await expect(button(person, "Invite")).toBeVisible();
  await expect(person).not.toContainText(email);
});

test("a second tab refreshing people never replaces a rename draft or overwrites a newer name", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await second.goto("/website-settings.html#people");
  const rename = async (tab, value) => {
    await button(row(tab.locator("#people"), "Wes"), "Rename").click();
    await tab
      .getByRole("dialog")
      .getByLabel("Name", { exact: true })
      .fill(value);
  };
  await rename(page, "Unsubmitted name");
  await rename(second, "Wesley");
  await button(second.getByRole("dialog"), "Save").click();
  await expect(page.locator("#people")).toContainText("Wesley");
  const draft = page.getByRole("dialog");
  await expect(draft.getByLabel("Name", { exact: true })).toHaveValue(
    "Unsubmitted name",
  );
  await button(draft, "Save").click();
  await expect(draft.getByRole("alert")).toContainText("list changed");
  await button(draft, "Cancel").click();
  await page.reload();
  await expect(row(page.locator("#people"), "Wesley")).toBeVisible();
});

test("responsibilities links keep the person's ID after a rename and archive and open separately from settings drafts", async ({
  page,
}) => {
  const people = page.locator("#people"),
    dialog = page.getByRole("dialog"),
    link = (name) =>
      people.getByRole("link", {
        name: "View responsibilities for " + name,
        exact: true,
      }),
    draft = page.getByLabel("Owner 1", { exact: true });
  await expect(link("Wes")).toBeVisible();
  const id = await people
    .locator("option", { hasText: "Wes" })
    .getAttribute("value");
  expect(id).toBeTruthy();
  const href = "/tasks.html?view=responsibilities&person=" + id;
  await expect(link("Wes")).toHaveAttribute("href", href);
  await draft.fill("Unsaved draft");
  const popup = page.waitForEvent("popup");
  await link("Wes").click();
  const tasks = await popup;
  await expect(tasks).toHaveURL(origin + href);
  await tasks.close();
  await expect(draft).toHaveValue("Unsaved draft");
  await button(row(people, "Wes"), "Rename").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Wesley");
  await button(dialog, "Save").click();
  await expect(link("Wesley")).toHaveAttribute("href", href);
  await button(row(people, "Wesley"), "Archive").click();
  await button(dialog, "Archive").click();
  await people.getByText("Archived (1)", { exact: true }).click();
  await expect(link("Wesley")).toHaveAttribute("href", href);
  await expect(draft).toHaveValue("Unsaved draft");
});

test("Position changes keep the person and department memberships intact", async ({
  page,
}) => {
  const person = row(page.locator("#people"), "Wes"),
    dialog = page.getByRole("dialog"),
    position = dialog.getByLabel("Position", { exact: true });
  await button(person, "Departments").click();
  await dialog.getByLabel("Departments", { exact: true }).fill("Mill");
  await button(dialog, "Save").click();
  await expect(person).toContainText("Mill");
  await button(person, "Position").click();
  await position.fill("CNC Programmer");
  await button(dialog, "Save").click();
  await expect(person).toContainText("CNC Programmer");
  await page.reload();
  await expect(person).toContainText("CNC Programmer");
  await button(person, "Position").click();
  await expect(position).toHaveValue("CNC Programmer");
  await position.clear();
  await button(dialog, "Save").click();
  await expect(dialog).toHaveCount(0);
  await expect(person).not.toContainText("CNC Programmer");
  await expect(person).toContainText("Mill");
});

test("Department memberships are opt in and can be cleared", async ({
  page,
}) => {
  const person = row(page.locator("#people"), "Wes");
  const dialog = page.getByRole("dialog");
  await button(person, "Departments").click();
  await dialog
    .getByLabel("Departments", { exact: true })
    .fill("mill, Shipping, MILL");
  await button(dialog, "Save").click();
  await expect(person).toContainText("Mill, Shipping");
  await page.reload();
  await button(person, "Departments").click();
  await dialog.getByLabel("Departments", { exact: true }).clear();
  await button(dialog, "Save").click();
  await expect(dialog).toHaveCount(0);
  await expect(person).not.toContainText("Shipping");
});
