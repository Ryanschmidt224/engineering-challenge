import { expect, test } from "@playwright/test";

const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
const row = (where, name) => where.getByRole("group", { name, exact: true });

test.beforeEach(async ({ page, context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: baseURL,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/website-settings.html#people");
});

test("People are linked project owners and vendors stay separate", async ({
  page,
}) => {
  const people = page.locator("#people"),
    vendors = page.locator("#vendors"),
    dialog = page.getByRole("dialog"),
    name = dialog.getByLabel("Name", { exact: true }),
    myName = people.getByRole("combobox", { name: "My name", exact: true });
  await expect(people.locator(":scope > summary")).toContainText(
    "In-house people",
  );
  await expect(vendors.locator(":scope > summary")).toContainText(
    "Outside vendors (OSV)",
  );
  await expect(row(people, "Ryan")).toContainText("You");
  await expect(button(row(people, "Ryan"), "Invite")).toHaveCount(0);
  const firstTag = page.getByLabel("Tag 1", { exact: true });
  const savedTag = await firstTag.inputValue();
  await firstTag.fill("Unsubmitted change");
  await button(people, "Add person").click();
  await name.fill("Taylor");
  await name.press("Enter");
  await expect(row(people, "Taylor")).toBeVisible();
  const defaultOwner = page.getByLabel("Default project owner", {
    exact: true,
  });
  await defaultOwner.selectOption({ label: "Taylor" });
  const taylor = await defaultOwner.inputValue();
  await myName.selectOption({ label: "Taylor" });
  await button(dialog, "Cancel").click();
  await expect(row(people, "Ryan")).toContainText("You");
  await myName.selectOption({ label: "Taylor" });
  await button(dialog, "Transfer and change").click();
  await expect(row(people, "Taylor")).toContainText("You");
  await expect(button(row(people, "Taylor"), "Archive")).toHaveCount(0);
  await myName.selectOption({ label: "Ryan" });
  await button(dialog, "Transfer and change").click();
  await expect(row(people, "Ryan")).toContainText("You");
  await button(row(people, "Taylor"), "Rename").click();
  await name.fill("Taylor Walker");
  await button(dialog, "Save").click();
  await expect(row(people, "Taylor Walker")).toBeVisible();
  await expect(defaultOwner).toHaveValue(taylor);
  await expect(defaultOwner.locator("option:checked")).toHaveText(
    "Taylor Walker",
  );
  await expect(page.getByLabel("Tag 1", { exact: true })).toHaveValue(
    "Unsubmitted change",
  );
  await vendors.locator(":scope > summary").click();
  await expect(vendors).toContainText(
    "Manufacturing suggests vendors from this list.",
  );
  await expect(vendors).toContainText("one-off vendor");
  await button(vendors, "Add vendor").click();
  await name.fill("Outside Fabrication");
  await button(dialog, "Add vendor").click();
  const vendor = row(vendors, "Outside Fabrication");
  await expect(vendor).toBeVisible();
  await expect(button(vendor, "Invite")).toHaveCount(0);
  await expect(button(vendor, "Position")).toHaveCount(0);
  await expect(vendor.getByRole("link")).toHaveCount(0);
  await expect(row(people, "Outside Fabrication")).toHaveCount(0);
  await expect(
    defaultOwner.locator("option", { hasText: "Outside Fabrication" }),
  ).toHaveCount(0);
  await button(vendor, "Archive").click();
  await button(dialog, "Archive").click();
  await vendors.getByText("Archived (1)", { exact: true }).click();
  await button(vendor, "Restore").click();
  await expect(button(vendor, "Archive")).toBeVisible();
  await page.reload();
  await expect(firstTag).toHaveValue(savedTag);
  await expect(row(people, "Taylor Walker")).toBeVisible();
});

test("a project and its default owner follow a rename and require a handoff before archiving", async ({
  page,
  context,
}) => {
  const people = page.locator("#people"),
    dialog = page.getByRole("dialog"),
    owner = page.getByLabel("Default project owner", { exact: true }),
    selected = owner.locator("option:checked");
  await owner.selectOption({ label: "Wes" });
  const id = await owner.inputValue();
  await button(page, "Save settings").click();
  await expect(page.locator("[data-notice]")).toHaveText(
    "Website settings saved.",
  );
  const project = await context.newPage();
  await project.goto("/project.html");
  await button(project, "New workspace").click();
  await expect(
    project.getByLabel("Project owner", { exact: true }),
  ).toHaveValue("Wes");
  await project
    .getByLabel("Workspace name", { exact: true })
    .fill("Fixture handoff");
  await button(project, "Create workspace").click();
  await expect(project).toHaveURL(/project=[a-z0-9-]+/);
  const projectId = new URL(project.url()).searchParams.get("project");
  const currentOwner = async () =>
    (
      await (
        await context.request.get(
          "/api/project-engine/projects/" + projectId + "/state",
        )
      ).json()
    ).project.owner_name;
  expect(await currentOwner()).toBe("Wes");
  await page.setViewportSize({ width: 320, height: 700 });
  await button(row(people, "Wes"), "Rename").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Wesley");
  await button(dialog, "Save").click();
  await expect(selected).toHaveText("Wesley");
  await expect(owner).toHaveValue(id);
  expect(await currentOwner()).toBe("Wesley");

  const person = row(people, "Wesley"),
    transfer = person.getByRole("combobox", {
      name: "Transfer duties to",
      exact: true,
    });
  await button(person, "Archive").click();
  await expect(transfer.locator("option", { hasText: "Wesley" })).toHaveCount(
    0,
  );
  await button(person, "Archive person").click();
  await expect(person.getByRole("alert")).toContainText(/transfer/i);
  expect(await currentOwner()).toBe("Wesley");
  await transfer.selectOption({ label: "Wyatt" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await button(person, "Transfer and archive").click();
  await expect(selected).toHaveText("Wyatt");
  await expect(person).toHaveCount(0);
  expect(await currentOwner()).toBe("Wyatt");
  await project.reload();
  await button(project, "Workspace settings").click();
  await expect(
    project.getByLabel("Project owner", { exact: true }),
  ).toHaveValue("Wyatt");
});

test("People can restore project owner choices when nobody is eligible", async ({
  page,
}) => {
  const settingsRoute = "**/api/project-engine/settings";
  await page.route(settingsRoute, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({
      response,
      json: { ...data, ownerPeople: [], defaultOwnerId: null },
    });
  });
  await page.reload();
  const owner = page.getByLabel("Default project owner", { exact: true });
  await expect(owner).toBeDisabled();
  await page.unroute(settingsRoute);
  await button(page.locator("#people"), "Add person").click();
  const name = page.getByRole("dialog").getByLabel("Name", { exact: true });
  await expect(name).toHaveAttribute("maxlength", "80");
  await name.fill("Alex");
  await name.press("Enter");
  await expect(owner).toBeEnabled();
  await expect(owner.locator("option:checked")).toHaveText("Ryan");
  await owner.selectOption({ label: "Alex" });
});

test("invitation link appears once inside the owner dialog and can be replaced or revoked", async ({
  page,
  context,
  baseURL: origin,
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
  const selected = page.getByLabel("Default project owner", { exact: true });
  await selected.selectOption({ label: "Wes" });
  const id = await selected.inputValue();
  await rename(page, "Unsubmitted name");
  await rename(second, "Wesley");
  await button(second.getByRole("dialog"), "Save").click();
  await expect(page.locator("#people")).toContainText("Wesley");
  await expect(selected.locator("option:checked")).toHaveText("Wesley");
  await expect(selected).toHaveValue(id);
  const draft = page.getByRole("dialog");
  await expect(draft.getByLabel("Name", { exact: true })).toHaveValue(
    "Unsubmitted name",
  );
  await button(draft, "Save").click();
  await expect(draft.getByRole("alert")).toContainText("list changed");
  await button(draft, "Cancel").click();
  await button(page, "Save settings").click();
  await expect(page.locator("[data-notice]")).toHaveText(
    "Website settings saved.",
  );
  await page.reload();
  await expect(row(page.locator("#people"), "Wesley")).toBeVisible();
  await expect(selected).toHaveValue(id);
});

test("responsibilities links keep the person's ID after a rename and archive and open separately from settings drafts", async ({
  page,
  baseURL: origin,
}) => {
  const people = page.locator("#people"),
    dialog = page.getByRole("dialog"),
    link = (name) =>
      people.getByRole("link", {
        name: "View responsibilities for " + name,
        exact: true,
      }),
    draft = page.getByLabel("Tag 1", { exact: true });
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
  await button(row(people, "Wesley"), "Archive person").click();
  await people.getByText("Archived (1)", { exact: true }).click();
  await expect(
    page
      .getByLabel("Default project owner", { exact: true })
      .locator("option", { hasText: "Wesley" }),
  ).toHaveCount(0);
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
