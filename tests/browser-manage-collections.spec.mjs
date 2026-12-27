import { expect, test } from "@playwright/test";

const endpoint = "/api/project-engine/part-organization";
const personal = (id) => "/api/project-engine/my-parts?profile=" + id;
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function setup({ page, request, baseURL, context, simple = false }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  const { origin } = new URL(baseURL);
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const get = async (path = endpoint) => {
    const response = await api.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const put = async (path, patch) => {
    const { profiles, ...current } = await get(path);
    const response = await api.put(path, {
      headers: { origin },
      data: { ...current, ...patch },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { people } = await get("/api/team");
  const wes = people.find((p) => p.name === "Wes"),
    wyatt = people.find((p) => p.name === "Wyatt");
  const library = "/api/project-engine/library";
  const part = await api.post(library, {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      details: { name: "Drive hub", part_number: "DH101" },
    },
  });
  expect(part.ok(), await part.text()).toBe(true);
  const { partId } = (await get(library)).items.find(
    (p) => p.name === "Drive hub",
  );
  const collections = [
    {
      id: "group-0",
      name: "Tooling",
      description: "Fixtures for the mill",
      ...(simple ? {} : { ownerId: wes.id }),
      partIds: [],
    },
    {
      id: "group-1",
      name: "Drive 10",
      description: "Prototype",
      ...(simple ? {} : { ownerId: wes.id }),
      partIds: [partId],
    },
    { id: "group-2", name: "Drive 2", description: "Stock", partIds: [partId] },
    {
      id: "group-3",
      name: "Purchased",
      description: "Prototype",
      ...(simple ? {} : { ownerId: wyatt.id }),
      partIds: [],
    },
  ];
  await put(endpoint, { collections });
  await put(personal("owner"), { collections: ["group-2"], parts: [partId] });
  const rail = page.locator("#parts-rail"),
    editor = page.locator("#parts-organize");
  const open = async ({ bulk = true } = {}) => {
    if (!(await rail.isVisible())) await button(page, "Browse parts").click();
    await button(rail, "Manage collections").click();
    await expect(
      editor.getByRole("heading", { name: "Manage collections" }),
    ).toBeVisible();
    await expect(editor.getByRole("checkbox")).toHaveCount(0);
    if (bulk) await button(editor, "Bulk Select").click();
  };
  const check = (name) => editor.getByRole("checkbox", { name, exact: true });
  return {
    get,
    put,
    open,
    editor,
    rail,
    check,
    all: check("Select visible"),
    search: editor.getByRole("searchbox"),
    action: editor.getByLabel("Bulk action"),
    save: button(editor, "Save changes"),
    owner: editor.getByLabel("New owner"),
    wes,
    wyatt,
    partId,
    collections,
  };
}

test("Owner changes apply to selected collections only and preserve part memberships and personal lists", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const {
    get,
    open,
    editor,
    check,
    all,
    search,
    action,
    save,
    owner,
    wyatt,
    collections,
  } = await setup({ page, request, context, baseURL });
  const before = await get(personal("owner"));
  await page.goto("/items.html");
  await open();
  await expect(editor.getByRole("button", { name: /delete/i })).toHaveCount(0);
  await expect(save).toBeDisabled();
  await search.fill("dh101");
  await expect(editor.locator(".collection-manager-choice")).toHaveCount(2);
  await check("Drive 10").check();
  await expect(all).toHaveJSProperty("indeterminate", true);
  await search.fill("stock drive");
  await all.check();
  await expect(editor.getByRole("status")).toContainText(
    "2 selected · 1 hidden",
  );
  await search.fill("Mill Wes");
  await expect(check("Tooling")).toBeVisible();
  await expect(check("Tooling")).not.toBeChecked();
  await button(editor, "Clear selection").click();
  await expect(editor.getByRole("status")).toContainText("0 selected");
  await search.fill("dh101");
  await all.check();
  await search.clear();
  await action.selectOption({ label: "Change owner" });
  await expect(save).toBeDisabled();
  await owner.selectOption(wyatt.id);
  await save.click();
  await expect(editor).toBeHidden();
  const changed = (await get()).collections;
  expect(changed).toEqual(
    collections.map((c) =>
      c.partIds.length ? { ...c, ownerId: wyatt.id } : c,
    ),
  );
  expect(await get(personal("owner"))).toEqual(before);
  await open();
  await editor.getByLabel("Filter by owner").selectOption(wyatt.id);
  await expect(editor.locator(".collection-manager-choice")).toHaveCount(3);
  await all.check();
  await action.selectOption({ label: "Change owner" });
  await owner.selectOption(wyatt.id);
  await expect(save).toBeDisabled();
  await owner.selectOption({ label: "Unassigned" });
  await save.click();
  await expect(editor).toBeHidden();
  const after = (await get()).collections;
  expect(after[0]).toEqual(collections[0]);
  for (const row of after.slice(1)) expect(row).not.toHaveProperty("ownerId");
});

test("Profile additions and removals on a phone preserve prior order, parts, other users and shared collection records", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { get, put, open, editor, rail, all, action, save, wes, partId } =
    await setup({ page, request, context, baseURL });
  await put(personal(wes.id), {
    collections: ["group-3", "group-0"],
    parts: [partId],
  });
  const shared = await get(),
    before = await get(personal("owner"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/items.html");
  await button(page, "Browse parts").click();
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    rail.getByRole("combobox", { name: "List profile" }).selectOption(wes.id),
  ]);
  await open();
  await expect(editor).toContainText("List profile · Wes");
  await editor
    .getByLabel("Filter by My collections")
    .selectOption({ label: "Outside My collections" });
  await all.check();
  await action.selectOption({ label: "Add to My collections" });
  await expect(editor.getByRole("status")).toContainText("2 to update");
  expect(await editor.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
    true,
  );
  await save.click();
  await expect(editor).toBeHidden();
  expect(await get(personal(wes.id))).toMatchObject({
    parts: [partId],
    collections: ["group-3", "group-0", "group-2", "group-1"],
  });
  await open();
  await editor
    .getByLabel("Filter by My collections")
    .selectOption({ label: "In My collections" });
  await editor.getByRole("searchbox").fill("prototype");
  await all.check();
  await action.selectOption({ label: "Remove from My collections" });
  await save.click();
  await expect(editor).toBeHidden();
  expect(await get(personal(wes.id))).toMatchObject({
    parts: [partId],
    collections: ["group-0", "group-2"],
  });
  expect(await get(personal("owner"))).toEqual(before);
  expect(await get()).toEqual(shared);
});

test("A stale owner edit stays open without replacing someone else's work", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const {
    get,
    put,
    open,
    editor,
    check,
    action,
    owner,
    save,
    wes,
    collections,
  } = await setup({ page, request, context, baseURL });
  await page.goto("/items.html");
  await open();
  await check("Drive 2").check();
  await action.selectOption({ label: "Change owner" });
  await owner.selectOption(wes.id);
  collections[0].description = "Remote edit";
  await put(endpoint, { collections });
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Reload");
  await expect(check("Drive 2")).toBeChecked();
  await button(editor, "Cancel").click();
  await expect(editor).toBeHidden();
  expect((await get()).collections).toEqual(collections);
});

test("Simple Mode offers personal changes only and searching can never submit them", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { get, open, editor, search, action, save, all } = await setup({
    page,
    request,
    context,
    baseURL,
    simple: true,
  });
  await page.goto("/items.html");
  await open();
  await expect(editor.getByLabel("Filter by owner")).toHaveCount(0);
  await expect(action.locator("option")).toHaveText([
    "Choose action",
    "Add to My collections",
    "Remove from My collections",
  ]);
  await search.fill("Drive");
  await all.check();
  await action.selectOption({ label: "Add to My collections" });
  await expect(save).toBeEnabled();
  await search.press("Enter");
  await expect(editor).toBeVisible();
  await search.press("Escape");
  await expect(editor).toBeHidden();
  expect((await get(personal("owner"))).collections).toEqual(["group-2"]);
  await open();
  await all.check();
  await action.selectOption({ label: "Add to My collections" });
  await save.click();
  await expect(editor).toBeHidden();
  expect((await get(personal("owner"))).collections).toHaveLength(4);
});

test("A collection's plus menu offers only applicable actions and saves one reviewed change", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { get, open, editor, owner, save, wyatt, collections } = await setup({
    page,
    request,
    context,
    baseURL,
  });
  const before = await get(personal("owner"));
  const tooling = button(editor, "Actions for Tooling");
  const menu = page.getByRole("menu");
  const choice = (name) => menu.getByRole("menuitem", { name, exact: true });
  const expectChoices = async (included) => {
    await expect(menu.getByRole("menuitem")).toHaveCount(2);
    await expect(choice("Change owner")).toBeVisible();
    await expect(
      choice(included ? "Remove from My collections" : "Add to My collections"),
    ).toBeVisible();
  };
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/items.html");
  await open({ bulk: false });
  await expect(tooling).toHaveAttribute("aria-haspopup", "menu");
  await expect(tooling.locator("svg")).toBeVisible();
  await expect(tooling.locator("svg")).not.toHaveCSS("stroke", "none");
  await tooling.press("Enter");
  await expectChoices(false);
  await expect(tooling).toHaveAttribute("aria-expanded", "true");
  const choices = menu.getByRole("menuitem");
  await expect(choices.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(choices.last()).toBeFocused();
  await page.screenshot({
    path: info.outputPath("manage-collections-menu.png"),
  });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(tooling).toBeFocused();
  await expect(tooling).toHaveAttribute("aria-expanded", "false");
  await tooling.press("Enter");
  await choice("Change owner").press("Enter");
  await expect(menu).toBeHidden();
  await expect(owner).toBeFocused();
  await expect(editor.getByRole("status")).toHaveText("Tooling · Change owner");
  await expect(save).toBeDisabled();
  await owner.selectOption(wyatt.id);
  await expect(save).toBeEnabled();
  await expect(editor.getByRole("checkbox")).toHaveCount(0);
  expect((await get()).collections).toEqual(collections);
  await save.click();
  await expect(editor).toBeHidden();
  const changed = await get();
  expect(changed.collections).toEqual(
    collections.map((c) =>
      c.name === "Tooling" ? { ...c, ownerId: wyatt.id } : c,
    ),
  );
  expect(await get(personal("owner"))).toEqual(before);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button(page, "Browse parts")).toBeVisible();
  await open({ bulk: false });
  await expect(tooling.locator("svg")).not.toHaveCSS("stroke", "none");
  await tooling.click();
  await expectChoices(false);
  const box = await menu.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  const trigger = await tooling.boundingBox();
  expect(
    box.y >= trigger.y + trigger.height || box.y + box.height <= trigger.y,
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("manage-collections-menu-phone.png"),
  });
  await choice("Add to My collections").click();
  await expect(editor.getByRole("status")).toHaveText(
    "Tooling · Add to My collections",
  );
  await expect(save).toBeEnabled();
  expect(await get(personal("owner"))).toEqual(before);
  await save.click();
  await expect(editor).toBeHidden();
  expect((await get(personal("owner"))).collections).toEqual([
    "group-2",
    "group-0",
  ]);
  await open({ bulk: false });
  await tooling.click();
  await expectChoices(true);
  await choice("Remove from My collections").click();
  await expect(editor.getByRole("status")).toHaveText(
    "Tooling · Remove from My collections",
  );
  await save.click();
  await expect(editor).toBeHidden();
  expect((await get(personal("owner"))).collections).toEqual(
    before.collections,
  );
  expect(await get()).toEqual(changed);
});

test("Done exits Bulk Select, drops hidden checks, and restores the per-collection actions", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { open, editor, search, all, check, action, save, get } = await setup({
    page,
    request,
    context,
    baseURL,
  });
  const before = await get(personal("owner"));
  await page.goto("/items.html");
  await open();
  await expect(button(editor, "Actions for Tooling")).toHaveCount(0);
  await check("Tooling").check();
  await search.fill("Drive");
  await check("Drive 10").check();
  await action.selectOption({ label: "Add to My collections" });
  await expect(save).toBeEnabled();
  await page.screenshot({
    path: info.outputPath("manage-collections-bulk.png"),
  });
  await button(editor, "Done").click();
  await expect(editor.getByRole("checkbox")).toHaveCount(0);
  await expect(button(editor, "Actions for Drive 10")).toBeVisible();
  await button(editor, "Bulk Select").click();
  await search.clear();
  await expect(all).not.toBeChecked();
  await expect(all).toHaveJSProperty("indeterminate", false);
  await expect(check("Drive 10")).not.toBeChecked();
  await expect(check("Tooling")).not.toBeChecked();
  await expect(save).toBeDisabled();
  expect(await get(personal("owner"))).toEqual(before);
});
