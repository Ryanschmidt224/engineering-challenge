import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const endpoint = "/api/project-engine/part-organization";
test("collection pins, search and direct editing stay separate from part pins on desktop and phone", async ({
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
  const rail = page.locator("#parts-rail"),
    editor = page.locator("#parts-organize"),
    contextBar = page.locator("#parts-context");
  await page.goto("/items.html");
  await expect(
    rail.locator(":scope > .parts-shortcut span").first(),
  ).toHaveText("All parts");
  const shortcuts = await rail
    .locator(":scope > .parts-shortcut span")
    .allTextContents();
  expect(shortcuts.slice(0, 8)).toEqual([
    "All parts",
    "Assemblies",
    "Individual parts",
    "Pinned",
    "Common parts",
    "Tools & equipment",
    "Categories & families",
    "Pinned",
  ]);
  const filter = rail.getByRole("searchbox", { name: "Filter collections" });
  const onlyPins = button(rail, "Pinned collections");
  await button(rail, "Pin collection Drive fixtures").click();
  await expect(button(rail, "Unpin collection Drive fixtures")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect((await read()).pinned).toEqual([]);
  await filter.fill("FIX drive");
  await expect(button(rail, "Drive fixtures")).toBeVisible();
  await expect(button(rail, "Drive assemblies")).toHaveCount(0);
  await expect(button(rail, "Assembly fixtures")).toHaveCount(0);
  await onlyPins.click();
  await filter.fill("");
  await expect(button(rail, "Drive assemblies")).toHaveCount(0);
  await expect(button(rail, "Drive fixtures")).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop.png") });
  await button(rail, "Drive fixtures").click();
  await button(contextBar, "Edit collection").click();
  await editor.getByLabel("Collection name").fill("Final fixtures");
  await button(editor, "Save collection").click();
  await expect(button(rail, "Unpin collection Final fixtures")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.reload();
  await button(page, "Browse parts").click();
  await onlyPins.click();
  await expect(button(rail, "Final fixtures")).toBeVisible();
  await page.screenshot({ path: info.outputPath("phone.png"), fullPage: true });
  await button(rail, "Unpin collection Final fixtures").click();
  await expect(rail).toContainText("No pinned collections");
  await onlyPins.click();
  await button(rail, "Final fixtures").click();
  await button(contextBar, "Delete collection").click();
  await expect(editor).toContainText("1 member.");
  await expect(editor).toContainText("published configurations");
  await button(editor, "Cancel").click();
  expect((await read()).collections.length).toBe(3);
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
  const stock = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/inventory")) stock.push(r.method());
  });
  await page.goto("/items.html");
  const rows = page.locator("#items-list [data-catalog-id]");
  const labels = rows.locator('[data-field="collections"]');
  await expect(rows).toHaveCount(3);
  await expect(labels).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Filter collections by owner" }),
  ).toHaveCount(0);
  const simple = await get(endpoint);
  simple.collections[0].ownerId = (await get("/api/team")).people[0].id;
  expect(
    (await api.put(endpoint, { headers: { origin }, data: simple })).status(),
  ).toBe(403);
  await button(page, "Columns").click();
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
  await button(page, "Filters").click();
  await page
    .locator("#items-criteria-choices")
    .getByLabel("Collections")
    .check();
  await page.locator("#items-criteria-done").click();
  const filter = page.getByRole("combobox", {
    name: "Collections",
    exact: true,
  });
  await filter.selectOption({ label: "Service" });
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(labels).toHaveText(["Assembly, Service", "Service"]);
  await expect(filter).toHaveValue("b");
  await expect(page.locator("#items-count")).toHaveText("2 items");
  const editor = page.locator("#parts-organize");
  async function organize() {
    await button(page, "Bulk Select").click();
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
  await expect(page.locator("#items-count")).toHaveText("0 items");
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

test("collection owners follow People, filter with pins and leave member assignments alone", async ({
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
  await button(rail, "New collection").click();
  await editor.getByLabel("Collection name").fill("Cooling");
  await expect(selector).toHaveValue("");
  await selector.selectOption(wes.id);
  await button(editor, "Create collection").click();
  await expect(heading).toContainText("Owner · Wes");
  await button(heading, "Add parts").click();
  await editor.getByRole("checkbox", { name: /Fan hub/ }).check();
  await button(editor, "Save selection").click();
  await expect(editor).toBeHidden();
  await button(rail, "Pin collection Cooling").click();
  await expect(button(rail, "Unpin collection Cooling")).toBeVisible();
  await button(rail, "New collection").click();
  await editor.getByLabel("Collection name").fill("Controls");
  await button(editor, "Create collection").click();
  await expect(heading).toContainText("Owner · Unassigned");
  await filter.selectOption({ label: "Unassigned" });
  await expect(button(rail, "Cooling")).toHaveCount(0);
  await filter.selectOption(wes.id);
  await button(rail, "Pinned collections").click();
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
  await button(page, "Bulk Select").click();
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
    pinned: true,
  });
  const updated = (await read(library)).items.find(
    (p) => p.partId === member.partId,
  );
  expect(updated.partOwner).toEqual(member.partOwner);
  await page.setViewportSize({ width: 360, height: 780 });
  await button(heading, "Edit collection").click();
  await selector.selectOption("");
  await button(editor, "Save collection").click();
  await expect(heading).toContainText("Owner · Unassigned");
  expect(
    (await read()).collections.find((c) => c.id === changed.id),
  ).not.toHaveProperty("ownerId");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
