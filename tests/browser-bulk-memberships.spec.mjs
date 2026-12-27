import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const endpoint = "/api/project-engine/part-organization";
const library = "/api/project-engine/library";

async function fixture({ request, context, baseURL }, simple = false) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path = endpoint) => (await api.get(path)).json();
  for (const [name, part_number] of [
    ["Fixture spindle", "F101"],
    ["Fixture plate", "F102"],
    ["Wrench", "W101"],
  ]) {
    const saved = await api.post(library, {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        assignNumber: false,
        details: { name, part_number },
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  const { items } = await read(library);
  const [spindle, plate, wrench] = ["F101", "F102", "W101"].map(
    (code) => items.find((p) => p.part_number === code).partId,
  );
  const record = (name, description, partIds) => ({
    id: name.toLowerCase(),
    name,
    description,
    partIds,
  });
  const data = {
    ...(await read()),
    collections: [
      record("Turning", "Lathe operations", [spindle, wrench]),
      record("Inspection", "Metrology", [plate]),
      record("Service", "Legacy fixtures", [spindle, plate, wrench]),
      ...Array.from({ length: 102 }, (_, i) => record("Group" + i, "", [])),
      record("Spares", "Shipping shelf", [wrench]),
    ],
  };
  const saved = await api.put(endpoint, { headers: { origin }, data });
  expect(saved.ok(), await saved.text()).toBe(true);
  const members = async (name) =>
    (await read()).collections.find((g) => g.name === name).partIds.sort();
  return { members, read, spindle, plate, wrench };
}

async function selectFixtures(page) {
  await button(page, "Bulk Select").click();
  await expect(button(page, "Change collections")).toBeDisabled();
  await page.getByLabel("Select all filtered").check();
  await button(page, "Change collections").click();
  const editor = page.locator("#parts-organize");
  await expect(editor).toContainText("2 selected parts");
  return {
    editor,
    search: editor.getByRole("searchbox", { name: "Filter collections" }),
    mode: editor.getByRole("combobox", { name: "Collection action" }),
    pick: (name) => editor.getByRole("checkbox", { name, exact: true }),
    apply: button(editor, "Apply changes"),
  };
}

test("Add and remove mixed memberships, retaining filtered choices and unrelated parts in Simple Mode", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { members, spindle, plate, wrench } = await fixture(
    { request, context, baseURL },
    true,
  );
  const writes = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith(endpoint))
      writes.push(r.url());
  });
  await page.goto("/items.html");
  await page.locator("#items-search").fill("Fixture");
  const { editor, search, mode, pick, apply } = await selectFixtures(page);
  await expect(pick("Service")).toBeDisabled();
  await expect(button(editor, "Show more collections")).toBeVisible();
  await search.fill("lathe");
  await expect(editor).toContainText("1 of 2 already in");
  await pick("Turning").check();
  await search.fill("SHIPPING");
  await expect(pick("Turning")).toHaveCount(0);
  await pick("Spares").check();
  await expect(editor).toContainText("2 chosen (1 hidden by filter)");
  await search.press("Enter");
  await expect(editor).toBeVisible();
  await mode.selectOption("remove");
  await expect(apply).toBeDisabled();
  await mode.selectOption("add");
  await expect(pick("Spares")).toBeChecked();
  await apply.click();
  await expect(editor).toBeHidden();
  expect(await members("Turning")).toEqual([spindle, plate, wrench].sort());
  expect(await members("Spares")).toEqual([spindle, plate, wrench].sort());
  expect(await members("Inspection")).toEqual([plate]);

  await selectFixtures(page);
  await mode.selectOption("remove");
  await search.fill("F102 metrology");
  await pick("Inspection").check();
  await search.fill("service");
  await pick("Service").check();
  await apply.click();
  await expect(editor).toBeHidden();
  expect(await members("Inspection")).toEqual([]);
  expect(await members("Service")).toEqual([wrench]);
  expect(await members("Turning")).toEqual([spindle, plate, wrench].sort());
  expect(writes).toHaveLength(2);
});

test("Replacing memberships on a phone requires confirmation and rejects a changed selection", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { members, read, spindle, plate, wrench } = await fixture({
    request,
    context,
    baseURL,
  });
  const original = await read();
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/items.html");
  await page.locator("#items-search").fill("Fixture");
  const { editor, search, mode, pick, apply } = await selectFixtures(page);
  await mode.selectOption("replace");
  const confirm = editor.getByRole("checkbox", {
    name: /Replace all memberships for/,
  });
  await expect(apply).toBeDisabled();
  await expect(editor).toContainText("from every collection");
  await search.fill("inspection");
  await pick("Inspection").check();
  await confirm.check();
  await search.fill("lathe");
  await pick("Turning").check();
  await expect(confirm).not.toBeChecked();
  await expect(apply).toBeDisabled();
  await expect(editor).toContainText("Memberships to add 2 · To remove 2");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await confirm.check();
  const selected = page.locator("#items-list .bulk-pick").first();
  await selected.uncheck();
  await apply.click();
  await expect(editor.getByRole("alert")).toContainText(
    "selected parts changed",
  );
  expect((await read()).revision).toBe(original.revision);
  await selected.check();
  await apply.click();
  await expect(editor).toBeHidden();
  expect(await members("Turning")).toEqual([spindle, plate, wrench].sort());
  expect(await members("Inspection")).toEqual([spindle, plate].sort());
  expect(await members("Service")).toEqual([wrench]);
  expect(await members("Spares")).toEqual([wrench]);
  expect((await read()).commonStock).toEqual(original.commonStock);
});
