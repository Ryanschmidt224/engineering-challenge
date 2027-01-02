import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const switchCollection = async (page) => {
  const toggle = page.getByRole("button", { name: /^Switch collection,/ });
  await toggle.click();
  await expect(page.locator(".parts-collection-picker")).toBeVisible();
};
const endpoint = "/api/project-engine/part-organization";
test("My collections stay in the chosen order while the full list can be searched and edited on desktop and phone", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const part = await api.post("/api/project-engine/library", {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      details: { name: "Drive hub", part_number: "DH101" },
    },
  });
  expect(part.ok(), await part.text()).toBe(true);
  const { items } = await (await api.get("/api/project-engine/library")).json();
  const partId = items.find((p) => p.name === "Drive hub").partId;
  const read = async () => await (await api.get(endpoint)).json();
  const save = await api.put(endpoint, {
    headers: { origin },
    data: {
      ...(await read()),
      collections: [
        "Drive assemblies",
        "Assembly fixtures",
        "Drive fixtures",
      ].map((name, i) => ({
        name,
        id: "group-" + i,
        description: "",
        partIds: i === 1 ? [] : [partId],
      })),
    },
  });
  expect(save.ok(), await save.text()).toBe(true);
  const prefs = "/api/project-engine/my-parts";
  const choices = await api.put(prefs, {
    headers: { origin },
    data: {
      ...(await (await api.get(prefs)).json()),
      collections: ["group-2", "group-1"],
    },
  });
  expect(choices.ok(), await choices.text()).toBe(true);
  const rail = page.getByRole("navigation", { name: "Part views" }),
    my = rail.locator(
      ".collection-option:has(.collection-pin[aria-pressed=true])",
    ),
    all = rail.locator("#parts-all-collections"),
    editor = page.locator("#parts-organize"),
    contextBar = page.locator("#parts-context");
  await page.goto("/items.html");
  const lists = button(rail, "Part lists");
  const collections = button(rail, "Collections");
  await expect(button(rail, "All parts")).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const label of ["All parts", "Common parts"])
    await expect(button(rail, label)).toBeVisible();
  for (const label of ["My parts", "Assemblies", "Components"])
    await expect(button(rail, label)).toHaveCount(0);
  await expect(rail.getByRole("link", { name: "Development" })).toHaveCount(0);
  await expect(rail.getByRole("link", { name: "Warehouse" })).toHaveAttribute(
    "href",
    "/workshop.html?from=parts",
  );
  const first = await lists.boundingBox();
  const second = await collections.boundingBox();
  expect(first.x + first.width).toBeLessThanOrEqual(second.x + 1);
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  const row = await button(rail, "All parts").boundingBox();
  expect(row.y).toBeGreaterThanOrEqual(first.y + first.height - 1);
  expect(row.y + row.height).toBeLessThanOrEqual(
    (await page.getByRole("region", { name: "Part directory" }).boundingBox())
      .y,
  );
  await expect(page.locator("#items-settings")).toBeVisible();
  await expect(
    rail.getByRole("link", { name: /Original records|Parts guide/ }),
  ).toHaveCount(0);
  await rail.getByText("Assembly workspaces", { exact: true }).click();
  await expect(
    rail.getByRole("link", { name: "Open workspaces" }),
  ).toBeVisible();
  await rail.getByText("Assembly workspaces", { exact: true }).click();
  await expect(button(rail, "Manage collections")).toBeHidden();
  await collections.click();
  await expect(button(rail, "All parts")).toBeHidden();
  await switchCollection(page);
  await expect(rail.getByRole("link", { name: "Development" })).toBeVisible();
  await expect(page.locator("#new-item")).toBeHidden();
  await expect(all.locator("summary")).toContainText("Pinned");
  await expect(all.locator(".parts-shortcut[aria-current] svg")).toBeVisible();
  await expect(button(all, "Manage collections")).toBeVisible();
  const selected = my.locator(".parts-shortcut span");
  const visible = all.locator(".parts-shortcut span");
  await expect(selected).toHaveText(["Drive fixtures", "Assembly fixtures"]);
  await expect(visible).toHaveText([
    "Drive fixtures",
    "Assembly fixtures",
    "Drive assemblies",
  ]);
  const filter = all.getByRole("searchbox", { name: "Filter collections" });
  await all.locator("summary").click();
  await filter.fill("DH101");
  await expect(visible).toHaveText(["Drive fixtures", "Drive assemblies"]);
  await filter.fill("missing");
  await expect(all).toContainText("No matching collections");
  await filter.fill("FIX drive");
  await expect(visible).toHaveText(["Drive fixtures"]);
  await filter.clear();
  await button(all, "Pin Drive assemblies").click();
  await expect(page.locator("#items-success")).toContainText(
    "Collection pinned.",
  );
  await switchCollection(page);
  await expect(selected).toHaveText([
    "Drive assemblies",
    "Drive fixtures",
    "Assembly fixtures",
  ]);
  await button(all, "Unpin Drive assemblies").click();
  await expect(page.locator("#items-success")).toContainText(
    "Collection unpinned.",
  );
  await lists.click();
  await collections.click();
  await switchCollection(page);
  await expect(selected).toHaveText(["Drive fixtures", "Assembly fixtures"]);
  await page.keyboard.press("Escape");
  await button(contextBar, "Unpin Drive fixtures").click();
  await expect(button(contextBar, "Pin Drive fixtures")).toBeVisible();
  await expect(page.locator("#items-list")).toContainText("Drive hub");
  await button(contextBar, "Pin Drive fixtures").click();
  await expect(button(contextBar, "Unpin Drive fixtures")).toBeVisible();
  await switchCollection(page);
  await page.screenshot({ path: info.outputPath("desktop.png") });
  await button(all, "Drive fixtures").click();
  await button(contextBar, "More").click();
  await button(contextBar, "Edit collection").click();
  await editor.getByLabel("Collection name").fill("Final fixtures");
  await button(editor, "Save collection").click();
  await expect(editor).toBeHidden();
  await switchCollection(page);
  await expect(button(all, "Final fixtures")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(all).toBeHidden();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.reload();
  await switchCollection(page);
  await expect(selected).toHaveText(["Final fixtures", "Assembly fixtures"]);
  await page.screenshot({ path: info.outputPath("phone.png"), fullPage: true });
  await button(all, "Final fixtures").click();
  await button(contextBar, "More").click();
  await button(contextBar, "Delete collection").click();
  await expect(editor).toContainText("1 member.");
  await expect(editor).toContainText("published configurations");
  await button(editor, "Cancel").click();
  expect((await read()).collections.length).toBe(3);
  await button(contextBar, "More").click();
  await button(contextBar, "Delete collection").click();
  await button(editor, "Delete collection").click();
  await expect(page.locator("#items-success")).toContainText(
    "All parts retained.",
  );
  expect((await read()).collections.map((c) => c.id)).toEqual([
    "group-0",
    "group-1",
  ]);
  await expect(page.locator("#items-list")).toContainText("Drive hub");
  await collections.click();
  await switchCollection(page);
  await expect(selected).toHaveText(["Assembly fixtures"]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a saved Collections column sorts, filters and updates mixed memberships in bulk without inventory", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  for (const [part_number, name] of [
    ["D1", "Drive"],
    ["D2", "Clamp"],
    ["D3", "Pulley"],
  ]) {
    const response = await api.post("/api/project-engine/library", {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        assignNumber: false,
        details: { name, part_number },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  const get = async (path) => (await api.get(path)).json();
  const { items } = await get("/api/project-engine/library");
  const part = (code) => items.find((p) => p.part_number === code).partId;
  const layout = "/api/project-engine/directory-layout?directory=parts";
  const save = await api.put(endpoint, {
    headers: { origin },
    data: {
      ...(await get(endpoint)),
      collections: [
        { id: "a", name: "Assembly", description: "", partIds: [part("D2")] },
        {
          id: "b",
          name: "Service",
          description: "",
          partIds: [part("D1"), part("D2")],
        },
      ],
    },
  });
  expect(save.ok(), await save.text()).toBe(true);
  const prefs = "/api/project-engine/my-parts";
  const choices = await api.put(prefs, {
    headers: { origin },
    data: {
      ...(await get(prefs)),
      parts: [part("D3"), part("D1")],
      collections: ["b"],
    },
  });
  expect(choices.ok(), await choices.text()).toBe(true);
  const stock = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/inventory")) stock.push(r.method());
  });
  await page.goto("/items.html");
  const rows = page.locator("#items-list [data-catalog-id]");
  const labels = rows.locator('[data-field="collections"]');
  await expect(rows).toHaveCount(3);
  await expect(labels).toHaveCount(0);
  await expect(page.locator("#items-selection")).toBeVisible();
  await page.goto("/items.html?category=mine");
  await expect(rows).toHaveText([/Pulley/, /Drive/]);
  await page.reload();
  await expect(rows).toHaveText([/Pulley/, /Drive/]);
  const number = page.locator('#items-head [data-field="number"]');
  await expect(number).not.toHaveAttribute("aria-sort");
  await number.getByRole("button").click();
  await expect(rows).toHaveText([/Drive/, /Pulley/]);
  await page.reload();
  await expect(rows).toHaveText([/Drive/, /Pulley/]);
  expect((await get(prefs)).parts).toEqual([part("D3"), part("D1")]);
  await button(page, "All parts").click();
  const rail = page.locator("#parts-rail");
  await button(rail, "Collections").click();
  await button(rail, "All collections").click();
  await switchCollection(page);
  await expect(button(rail, "Service")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Filter collections by owner" }),
  ).toHaveCount(0);
  await button(rail, "Part lists").click();
  await button(rail, "All parts").click();
  const simple = await get(endpoint);
  simple.collections[0].ownerId = (await get("/api/team")).people[0].id;
  expect(
    (await api.put(endpoint, { headers: { origin }, data: simple })).status(),
  ).toBe(403);
  await page.locator("#items-settings").click();
  await page.getByRole("menuitem", { name: "Columns", exact: true }).click();
  await page
    .locator("#items-columns-choices")
    .getByLabel("Collections")
    .check();
  await page.locator("#items-columns-done").click();
  await expect(labels).toHaveText(["Service", "Assembly, Service", "None"]);
  await page.locator('#items-head [data-field="collections"] button').click();
  await expect(labels).toHaveText(["Assembly, Service", "Service", "None"]);
  await expect
    .poll(async () => (await get(layout)).layout?.columns.visible)
    .toContain("collections");
  await page.locator("#items-criteria").click();
  const filter = page.getByRole("combobox", {
    name: "Collections",
    exact: true,
  });
  await filter.selectOption({ label: "In my collections" });
  await expect(rows).toHaveCount(2);
  await filter.selectOption({ label: "Multiple collections" });
  await expect(labels).toHaveText(["Assembly, Service"]);
  await filter.selectOption({ label: "Service" });
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(labels).toHaveText(["Assembly, Service", "Service"]);
  await page.locator("#items-criteria").click();
  await expect(filter).toHaveValue("b");
  await expect(page.locator("#items-count")).toHaveText("2 parts");
  const editor = page.locator("#parts-organize");
  async function organize() {
    await page.getByLabel("Select all filtered").check();
    await button(page.locator(".bulk-owners"), "Organize").click();
  }
  await organize();
  await expect(editor.getByLabel("Assembly", { exact: true })).toHaveJSProperty(
    "indeterminate",
    true,
  );
  await editor.getByLabel("Assembly", { exact: true }).check();
  await editor.getByLabel("Service", { exact: true }).uncheck();
  await button(editor, "Save changes").click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator("#items-count")).toHaveText("0 parts");
  await filter.selectOption({ label: "Assembly" });
  await expect(labels).toHaveText(["Assembly", "Assembly"]);
  await filter.selectOption({ label: "No collection" });
  await expect(rows).toContainText("Pulley");
  await page.setViewportSize({ width: 360, height: 780 });
  await labels.getByRole("button").click();
  await editor.getByLabel("Service", { exact: true }).check();
  await button(editor, "Save changes").click();
  await expect(rows).toHaveCount(0);
  await filter.selectOption({ label: "Any collection" });
  await expect(labels).toHaveText(["Assembly", "Assembly", "Service"]);
  await page.screenshot({
    path: info.outputPath("collections.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(stock).toEqual([]);
  const current = await get(endpoint);
  expect(current.collections[0].partIds.sort()).toEqual(
    [part("D1"), part("D2")].sort(),
  );
  expect(current.collections[1].partIds).toEqual([part("D3")]);
});

test("collection owners follow People, filter by name and leave member assignments alone", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const { origin } = new URL(baseURL);
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path = endpoint) => (await api.get(path)).json();
  const before = await read("/api/team");
  const wes = before.people.find((p) => p.name === "Wes");
  const wyatt = before.people.find((p) => p.name === "Wyatt");
  const library = "/api/project-engine/library";
  const part = await api.post(library, {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      details: { name: "Fan hub", part_number: "F201" },
    },
  });
  expect(part.ok(), await part.text()).toBe(true);
  const member = (await read(library)).items.find((p) => p.name === "Fan hub");
  const rail = page.locator("#parts-rail"),
    editor = page.locator("#parts-organize"),
    heading = page.locator("#parts-context");
  const selector = editor.getByRole("combobox", { name: "Collection owner" });
  const filter = rail.getByRole("combobox", {
    name: "Filter collections by owner",
  });
  await page.goto("/items.html");
  await button(rail, "Collections").click();
  await switchCollection(page);
  await expect(rail.locator("#parts-all-collections")).toBeVisible();
  const wizard = page.getByRole("dialog", { name: "New collection" });
  await button(rail, "New collection").click();
  await wizard.getByLabel("Collection name").fill("Cooling");
  const owner = wizard.getByRole("combobox", { name: "Owner" });
  await owner.selectOption(wes.id);
  await button(wizard, "Next").click();
  await expect(wizard.getByRole("searchbox")).toHaveCount(0);
  await button(wizard, "Create collection").click();
  await expect(heading).toContainText("Owner · Wes");
  await button(heading, "Add parts").click();
  await editor.getByRole("checkbox", { name: /Fan hub/ }).check();
  await button(editor, "Save selection").click();
  await expect(editor).toBeHidden();
  await switchCollection(page);
  await button(rail, "New collection").click();
  await wizard.getByLabel("Collection name").fill("Controls");
  await owner.selectOption("");
  await button(wizard, "Next").click();
  await button(wizard, "Create collection").click();
  await expect(heading.locator(".muted")).toHaveAttribute(
    "title",
    "Owner · Unassigned",
  );
  await switchCollection(page);
  await rail.locator("#parts-all-collections summary").click();
  await filter.selectOption({ label: "Unassigned" });
  await expect(button(rail, "Cooling")).toHaveCount(0);
  await filter.selectOption(wes.id);
  await expect(button(rail, "Controls")).toHaveCount(0);
  await button(rail, "Cooling").click();
  const rename = await api.post("/api/team", {
    headers: { origin },
    data: {
      action: "rename",
      id: wes.id,
      name: "Wesley",
      kind: "people",
      expectedRevision: before.revision,
    },
  });
  expect(rename.ok(), await rename.text()).toBe(true);
  await page.reload();
  await expect(heading).toContainText("Owner · Wesley");
  await page.getByLabel("Select all filtered").check();
  await button(page.locator(".bulk-owners"), "Organize").click();
  const quickOwner = editor.getByRole("combobox", {
    name: "New collection owner",
  });
  await expect(quickOwner).toBeHidden();
  await editor.getByLabel("New collection (optional)").fill("Spares");
  await quickOwner.selectOption(wyatt.id);
  await button(editor, "Save changes").click();
  await expect(editor).toBeHidden();
  expect(
    (await read()).collections.find((c) => c.name === "Spares"),
  ).toMatchObject({ ownerId: wyatt.id, partIds: [member.partId] });
  await button(heading, "More").click();
  await button(heading, "Edit collection").click();
  await expect(selector).toHaveValue(wes.id);
  await selector.selectOption(wyatt.id);
  await editor.getByLabel("Collection name").fill("Cooling equipment");
  await button(editor, "Save collection").click();
  await expect(heading).toContainText("Owner · Wyatt");
  const changed = (await read()).collections.find(
    (c) => c.name === "Cooling equipment",
  );
  expect(changed).toMatchObject({
    ownerId: wyatt.id,
    partIds: [member.partId],
  });
  const updated = (await read(library)).items.find(
    (p) => p.partId === member.partId,
  );
  expect(updated.partOwner).toEqual(member.partOwner);
  await page.setViewportSize({ width: 360, height: 780 });
  await button(heading, "More").click();
  await button(heading, "Edit collection").click();
  await selector.selectOption("");
  await button(editor, "Save collection").click();
  await expect(heading.locator(".muted")).toHaveAttribute(
    "title",
    "Owner · Unassigned",
  );
  expect(
    (await read()).collections.find((c) => c.id === changed.id),
  ).not.toHaveProperty("ownerId");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a failed personal list read leaves the shared directory usable and can be retried", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const { origin } = new URL(baseURL);
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const initial = await (await api.get(endpoint)).json();
  const shared = await api.put(endpoint, {
    headers: { origin },
    data: {
      ...initial,
      collections: [
        {
          id: "stock",
          name: "Stock room",
          description: "",
          partIds: [],
          pinned: true,
        },
      ],
    },
  });
  expect(shared.ok(), await shared.text()).toBe(true);
  await page.route(
    "**/api/project-engine/my-parts?profile=owner",
    (route) => route.fulfill({ status: 503, json: { error: "Please retry." } }),
    { times: 1 },
  );
  await page.goto("/items.html");
  const rail = page.locator("#parts-rail"),
    warning = page.locator("#parts-warning");
  await expect(warning).toContainText("Please retry.");
  await expect(button(rail, "My parts")).toHaveCount(0);
  await button(rail, "Collections").click();
  await switchCollection(page);
  await button(rail, "Stock room").click();
  await expect(page.locator("#parts-context h2")).toHaveText("Stock room");
  await button(warning, "Reload parts").click();
  await expect(warning).toBeEmpty();
  await switchCollection(page);
  await expect(
    button(rail.locator("#parts-all-collections"), "Unpin Stock room"),
  ).toBeVisible();
  await expect(page.locator("#parts-context h2")).toHaveText("Stock room");
});
