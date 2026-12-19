import { test, expect } from "@playwright/test";

const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const byLabel = (parent, name) => parent.getByLabel(name, { exact: true });

async function fixture({ page, context, baseURL, request }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  const post = async (path, expectedRevision, data) => {
    const response = await context.request.post(base + path, {
      headers: { origin: baseURL },
      data: { ...data, expectedRevision, operationId: crypto.randomUUID() },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { revision } = await post("", null, {
    name: "Assembly",
    prefix: "XY",
    digits: 3,
  });
  const { itemId, occurrenceId } = await post("/items", revision, {
    details: {
      name: "Housing",
      fields: {
        supply: "purchased",
        purchase_type: "off_the_shelf",
        mpn: "H-10",
      },
    },
    build: { quantity: 3 },
  });
  await page.addInitScript(() =>
    localStorage.setItem("bs-part-page-mode", "edit"),
  );
  await page.goto(
    "/project.html?" +
      new URLSearchParams({ project, item: itemId, occurrence: occurrenceId }),
  );
  const details = page.locator('[data-section="details"]');
  await details.locator(":scope > summary").click();
  const state = async () => (await context.request.get(base + "/state")).json();
  const active = async () =>
    (await state()).occurrences.filter((o) => !o.removed_at);
  return { details, state, active, itemId, occurrenceId, project, post };
}

test("Configurations keep their own numbers and change only the chosen position on Use here", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { details, state, active, itemId, occurrenceId } = await fixture({
    page,
    request,
    context,
    baseURL,
  });
  const toggle = byLabel(details, "Has configurations");
  await toggle.check();
  const table = details.getByRole("table", { name: "Configurations" });
  await expect(table).toContainText("Standard");
  const before = (await state()).items[0];
  await button(details, "Edit configuration").click();
  await byLabel(details, "Dimensions").fill("Ø12 mm");
  await byLabel(details, "Material").fill("6061");
  await button(details, "Save changes").click();
  await expect(table).toContainText("Ø12 mm");
  await button(details, "Add configuration").click();
  await expect(byLabel(details, "Material")).toHaveValue("6061");
  await byLabel(details, "Configuration").fill("Wide");
  await byLabel(details, "Dimensions").fill("Ø24 mm");
  await byLabel(details, "Auto assign part number").uncheck();
  await byLabel(details, "Part number").fill("XY890");
  await button(details, "Add configuration").click();
  await expect(table).toContainText("Wide");
  await expect(table).toContainText("XY890");
  expect(await active()).toMatchObject([
    { id: occurrenceId, item_id: itemId, quantity: 3 },
  ]);
  await expect(
    details.getByRole("heading", { name: "Preview · XY890 · Rev A" }),
  ).toBeVisible();
  await expect(button(details, "Edit part details")).toBeHidden();
  await button(table, "Preview Standard " + before.part_number).click();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(details.getByRole("alert")).toContainText("Keep configurations");
  await expect(button(details, "Use XY890 here")).toHaveCount(0);
  await button(table, "Preview Wide XY890").click();
  await button(details, "Use XY890 here").click();
  await expect(button(details, "Undo change")).toBeVisible();
  const [replacement] = await active();
  expect(replacement.quantity).toBe(3);
  expect(replacement.item_id).not.toBe(itemId);
  await button(details, "Undo change").click();
  await expect(button(details, "Undo change")).toHaveCount(0);
  expect(await active()).toMatchObject([
    { id: occurrenceId, item_id: itemId, quantity: 3 },
  ]);
});

test("Modification shows its read-only source, retains stock details, and does not place the source twice", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 845 });
  const { details, state, active } = await fixture({
    page,
    request,
    context,
    baseURL,
  });
  const before = (await state()).items[0];
  await button(details, "Create modification").click();
  await byLabel(details, "Part name").fill("Rebored housing");
  await byLabel(details, "Dimensions").fill("Bore 20 mm");
  await byLabel(details, "Modified by").selectOption("vendor");
  await button(details, "Create part").click();
  const use = details.getByRole("button", { name: /^Use .+ here$/ });
  await expect(use).toBeVisible();
  const lib = (await state()).libraryItems;
  const result = lib.find((row) => row.name === "Rebored housing");
  expect(result.standalone).toBe(true);
  expect(result.uses).toHaveLength(0);
  expect(result.part_number).not.toBe(before.part_number);
  await use.click();
  const original = button(details, "Original part · " + before.part_number);
  await original.click();
  await expect(details.getByText("H-10", { exact: true })).toBeVisible();
  await expect(details).toContainText("3 required here");
  await expect(button(details, "Edit part details")).toBeHidden();
  await button(details, "Modified part").click();
  await expect(
    details.getByText("Bore 20 mm", { exact: true }).last(),
  ).toBeVisible();
  await expect(
    details.getByText("Made to order by vendor", { exact: true }),
  ).toBeVisible();
  expect(await active()).toHaveLength(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button(page, "Done editing").click();
  await original.click();
  await expect(details.getByText("H-10", { exact: true })).toBeVisible();
});

test("Position picker preserves a preview without changing either placement until it is applied", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  const { details, state, active, itemId, occurrenceId, project, post } =
    await fixture({ page, context, baseURL, request });
  const { revision } = await post(
    "/items/" + itemId + "/variants",
    (await state()).project.revision,
    { action: "enable", occurrenceId },
  );
  const second = await post("/library-items", revision, {
    sourceProjectId: project,
    sourceItemId: itemId,
    sourceOccurrenceId: occurrenceId,
    build: { quantity: 6 },
  });
  await page.reload();
  await details.locator(":scope > summary").click();
  await button(details, "Add configuration").click();
  await byLabel(details, "Configuration").fill("Compact");
  await button(details, "Add configuration").click();
  const position = details.getByRole("combobox", { name: /^Position/ });
  await expect(position).toHaveValue(occurrenceId);
  await position.selectOption(second.occurrenceId);
  await expect(page).toHaveURL(new RegExp("occurrence=" + second.occurrenceId));
  await expect(byLabel(page, "Quantity")).toHaveValue("6");
  expect((await active()).map((row) => row.item_id)).toEqual([itemId, itemId]);
  await details.getByRole("button", { name: /^Use .+ here$/ }).click();
  await expect(button(details, "Undo change")).toBeVisible();
  const positions = await active();
  expect(positions.find((row) => row.id === occurrenceId)).toMatchObject({
    item_id: itemId,
    quantity: 3,
  });
  expect(positions.find((row) => row.quantity === 6).item_id).not.toBe(itemId);
});
