import { expect, test } from "@playwright/test";

const settings = "/items.html?view=my-settings";
const button = (root, name) => root.getByRole("button", { name });
async function mySettings(page) {
  await page.locator("#items-settings").click();
  await page
    .getByRole("menuitem", { name: "My settings", exact: true })
    .click();
}
async function showPins(page) {
  await button(page, /^Switch collection,/).click();
  await expect(page.locator("#parts-all-collections")).toBeVisible();
}
const pinned = (page) =>
  page.locator(
    '#parts-all-collections .collection-option:has(.collection-pin[aria-pressed="true"]) .parts-shortcut span',
  );
test.beforeEach(async ({ context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  for (const [name, part_number] of [
    ["Drive hub", "DH101"],
    ["Plate", "PL100"],
  ]) {
    const r = await api.post("/api/project-engine/library", {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        assignNumber: false,
        details: { name, part_number },
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const endpoint = "/api/project-engine/part-organization";
  const r = await api.put(endpoint, {
    headers: { origin },
    data: {
      ...(await (await api.get(endpoint)).json()),
      collections: ["Machining", "Assembly"].map((name, i) => ({
        name,
        id: "group-" + i,
        description: "",
        partIds: [],
      })),
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
});

test("Personal shortcuts are searchable, ordered, saved across visits and removable on a phone", async ({
  page,
}, info) => {
  await page.goto("/items.html");
  await mySettings(page);
  const area = page.locator(".my-settings");
  const search = area.getByRole("searchbox");
  const check = (name) => area.getByRole("checkbox", { name });
  await search.fill("DH10");
  await expect(check(/Plate/)).toHaveCount(0);
  await check(/Drive hub/).check();
  await search.fill("");
  await check(/Plate/).check();
  await button(area, /Move .*Plate up/).click();
  const rows = area.locator(".personal-order");
  await expect(rows.first()).toContainText("Plate");
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings.png") });
  await button(area, "My collections").click();
  await check("Machining").check();
  await check("Assembly").check();
  await button(area, "Move Assembly up").click();
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await button(area, "Done").click();
  await button(page.locator("#parts-rail"), /^Collections$/).click();
  await showPins(page);
  await expect(pinned(page)).toHaveText(["Assembly", "Machining"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(settings);
  await expect(rows.first()).toContainText("Plate");
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button(area, /Remove .*Plate from My parts/).click();
  await expect(check(/Plate/)).not.toBeChecked();
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Drive hub");
});

test("A stale settings tab protects a newer selection until the user reloads", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await Promise.all([page.goto(settings), second.goto(settings)]);
  const check = (root, name) => root.getByRole("checkbox", { name });
  await expect(check(second, /Plate/)).toBeVisible();
  await check(page, /Drive hub/).check();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await check(second, /Plate/).check();
  await expect(second.getByText(/Unsaved changes/)).toBeVisible();
  await expect(button(second, "Done")).toBeDisabled();
  await button(second, "Reload lists").click();
  await expect(check(second, /Drive hub/)).toBeChecked();
  await expect(check(second, /Plate/)).not.toBeChecked();
});

test("Switching list profiles keeps each person's parts and collections together across the directory and phone settings", async ({
  page,
  context,
}) => {
  const { people, ownerPersonId } = await (
    await context.request.get("/api/team")
  ).json();
  const active = people.filter((p) => !p.archived && p.id !== ownerPersonId);
  const member = active[0];
  const settingsPanel = page.locator(".my-settings");
  const rail = page.locator("#parts-rail");
  const rows = page.locator("#items-list [data-catalog-id]");
  const collections = pinned(page);
  const profile = (root) =>
    root.getByRole("combobox", { name: "List profile", exact: true });
  const choice = (name) => settingsPanel.getByRole("checkbox", { name });
  async function selectList(root, id) {
    // Check the newly loaded list, not just the native select value that
    // changes immediately while the previous person's choices are visible.
    await Promise.all([
      page.waitForEvent("domcontentloaded"),
      profile(root).selectOption(id),
    ]);
  }
  async function save(name) {
    await choice(name).check();
    await expect(
      settingsPanel.getByText("Saved", { exact: true }),
    ).toBeVisible();
  }
  async function checkPhone(root) {
    await expect(profile(root)).toBeVisible();
    expect(
      await profile(root).evaluate((select) => {
        const bounds = select.getBoundingClientRect();
        return (
          bounds.left >= 0 &&
          bounds.right <= innerWidth &&
          document.documentElement.scrollWidth <= innerWidth
        );
      }),
    ).toBe(true);
  }

  await page.goto(settings);
  await expect(profile(settingsPanel)).toHaveValue("owner");
  for (const person of active)
    await expect(
      profile(settingsPanel).locator('option[value="' + person.id + '"]'),
    ).toContainText(person.name);
  await save(/Drive hub/);
  await button(settingsPanel, "My collections").click();
  await save("Machining");
  await button(settingsPanel, "Done").click();
  await expect(profile(rail)).toHaveValue("owner");
  await button(rail, /^Collections$/).click();
  await showPins(page);
  await expect(collections).toHaveText(["Machining"]);
  await page.goto("/items.html?category=mine");
  await expect(rows).toHaveText([/Drive hub/]);

  await selectList(rail, member.id);
  await expect(profile(rail)).toHaveValue(member.id);
  await expect(rows).toHaveCount(0);
  await button(rail, /^Collections$/).click();
  await showPins(page);
  await expect(
    rail.locator("#parts-all-collections .parts-shortcut"),
  ).toHaveCount(2);
  await expect(collections).toHaveCount(0);
  await page.keyboard.press("Escape");
  await button(rail, "Part lists").click();
  await mySettings(page);
  await expect(profile(settingsPanel)).toHaveValue(member.id);
  await expect(choice(/Drive hub/)).not.toBeChecked();
  await save(/Plate/);
  await button(settingsPanel, "My collections").click();
  await expect(choice("Machining")).not.toBeChecked();
  await save("Assembly");

  await page.setViewportSize({ width: 360, height: 760 });
  await checkPhone(settingsPanel);
  await selectList(settingsPanel, "owner");
  await expect(profile(settingsPanel)).toHaveValue("owner");
  await button(settingsPanel, /^My parts$/).click();
  await expect(choice(/Drive hub/)).toBeChecked();
  await expect(choice(/Plate/)).not.toBeChecked();
  await button(settingsPanel, "My collections").click();
  await expect(choice("Machining")).toBeChecked();
  await expect(choice("Assembly")).not.toBeChecked();
  await button(settingsPanel, "Done").click();
  await checkPhone(rail);
  await expect(profile(rail)).toHaveValue("owner");
  await button(rail, /^Collections$/).click();
  await showPins(page);
  await expect(collections).toHaveText(["Machining"]);
  await page.keyboard.press("Escape");

  await selectList(rail, member.id);
  await checkPhone(rail);
  await expect(profile(rail)).toHaveValue(member.id);
  await button(rail, /^Collections$/).click();
  await showPins(page);
  await expect(collections).toHaveText(["Assembly"]);
  await page.goto("/items.html?category=mine");
  await expect(rows).toHaveText([/Plate/]);
  await page.reload();
  await expect(rows).toHaveText([/Plate/]);
});

test("The owner can check the active sign-in and a pending save locks the list profile", async ({
  page,
  context,
}) => {
  const { user } = await (await context.request.get("/api/accounts")).json();
  await page.goto(settings);
  const panel = page.locator(".my-settings");
  await button(panel, "View signed-in account").click();
  const account = page.getByRole("dialog", { name: "Owner account" });
  await expect(account).toContainText(user.email);
  await expect(button(account, "Sign out")).toBeVisible();
  await button(account, "Cancel").click();
  const profile = panel.getByRole("combobox", { name: "List profile" });
  let resume;
  const blocked = new Promise((resolve) => {
    resume = resolve;
  });
  await page.route(
    "**/api/project-engine/my-parts?profile=owner",
    async (route) => {
      if (route.request().method() === "PUT") await blocked;
      await route.continue();
    },
  );
  try {
    await panel.getByRole("checkbox", { name: /Plate/ }).check();
    await expect(profile).toBeDisabled();
  } finally {
    resume();
  }
  await expect(profile).toBeEnabled();
  await expect(panel.getByText("Saved", { exact: true })).toBeVisible();
});
