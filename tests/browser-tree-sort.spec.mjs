import { expect, test } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";

async function fixture({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  let expectedRevision = null;
  async function write(path, data) {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const result = await response.json();
    expectedRevision = result.revision;
    return result;
  }
  const state = async () => (await context.request.get(base + "/state")).json();
  const add = (name, parentId = null, details = {}) =>
    write("/items", { parentId, details: { name, ...details } });
  await write("", { name: "Tree order" });
  const drive = await add("Drive", null, { is_assembly: true });
  const parent = drive.occurrenceId;
  await add("Washer 10", parent);
  const rotor = await add("Rotor", parent, { is_assembly: true });
  await add("Seal", rotor.occurrenceId);
  await add("Bearing", rotor.occurrenceId);
  await add("washer 2", parent);
  await add("Zinc plated anchor", parent, { short_name: "Anchor" });
  await add("Axle");
  await write("/items/" + drive.itemId + "/placements", {
    sourceOccurrenceId: parent,
    build: { quantity: 2 },
  });
  return { project, parent, state };
}

for (const width of [1440, 390]) {
  test(
    "alphabetical sort affects just one assembly placement's direct children at " +
      width +
      "px",
    async ({ page, request, context, baseURL }) => {
      await page.setViewportSize({ width, height: 960 });
      const { project, parent, state } = await fixture({
        request,
        context,
        baseURL,
      });
      const before = await state();
      await page.goto("/project.html?project=" + project);
      await openProjectNavigation(page);
      const tree = page.getByRole("navigation", { name: "Feature tree" });
      const names = tree.locator(".project-tree-name");
      const nested = ["Rotor", "Seal", "Bearing"];
      const original = ["Washer 10", ...nested, "washer 2", "Anchor"];
      const sorted = ["Anchor", ...nested, "washer 2", "Washer 10"];
      const all = (children) => [
        "Drive",
        ...children,
        "Axle",
        "Drive (2)",
        ...original,
      ];
      await expect(names).toHaveText(all(original));
      const openMenu = () =>
        width === 1440
          ? tree
              .locator('[data-occurrence-id="' + parent + '"]')
              .click({ button: "right" })
          : tree
              .getByRole("button", { name: "Actions for Drive", exact: true })
              .first()
              .click();
      const sort = page.getByRole("menuitem", {
        name: "Sort alphabetically",
        exact: true,
      });
      await openMenu();
      await sort.click();
      await expect(names).toHaveText(all(sorted));
      if (width === 1440) {
        await page
          .getByRole("button", { name: "Undo sort", exact: true })
          .click();
        await expect(names).toHaveText(all(original));
        await openMenu();
        await sort.click();
        await expect(names).toHaveText(all(sorted));
      }
      await page.reload();
      await openProjectNavigation(page);
      await expect(names).toHaveText(all(sorted));
      await openMenu();
      await expect(sort).toBeDisabled();

      // Only sort_order on the target's direct children may change.
      const placements = ({ occurrences }) =>
        Object.fromEntries(
          occurrences.map((row) => [
            row.id,
            row.parent_id === parent ? { ...row, sort_order: null } : row,
          ]),
        );
      const after = await state();
      expect(placements(after)).toEqual(placements(before));
      expect(after.items).toEqual(before.items);
      if (width === 1440) {
        await page.keyboard.press("Escape");
        await tree
          .getByRole("button", { name: "Project tree actions" })
          .click();
        await sort.click();
        await expect(names).toHaveText([
          "Axle",
          "Drive",
          ...sorted,
          "Drive (2)",
          ...original,
        ]);

        // Sorting sets an order once, so manual controls remain usable.
        await tree.getByRole("button", { name: "Actions for Axle" }).click();
        await expect(sort).toHaveCount(0);
        await page.getByRole("menuitem", { name: "Move down" }).click();
        await expect(names).toHaveText(all(sorted));
      }
    },
  );
}

for (const width of [1440, 390]) {
  test(
    "a component can move directly between two children of a specific nested assembly at " +
      width +
      "px",
    async ({ page, request, context, baseURL }) => {
      await page.setViewportSize({ width, height: 1000 });
      const { project, parent, state } = await fixture({
        request,
        context,
        baseURL,
      });
      const before = await state();
      // The fixture includes a second copy of Drive. Select by placement,
      // since the item and display label are identical for both Rotors.
      const id = (name, parentId) =>
        before.occurrences.find(
          (row) =>
            row.parent_id === parentId &&
            before.items.find((item) => item.id === row.item_id).name === name,
        ).id;
      const rotor = id("Rotor", parent),
        bearing = id("Bearing", rotor),
        seal = id("Seal", rotor),
        axle = id("Axle", null);
      const order = (rows) =>
        rows
          .filter((row) => row.parent_id === rotor)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((row) => row.id);
      await page.goto("/project.html?project=" + project);
      await openProjectNavigation(page);
      const nav = page.getByRole("navigation", {
        name: "Feature tree",
        exact: true,
      });
      const row = (id) => nav.locator('[data-occurrence-id="' + id + '"]');
      const writes = [];
      page.on("request", (req) => {
        if (
          /\/occurrences\//.test(req.url()) &&
          ["POST", "PATCH"].includes(req.method())
        )
          writes.push(req.postDataJSON());
      });
      if (width === 1440) {
        await expect(row(bearing)).toBeVisible();
        await row(axle).dragTo(row(bearing), {
          targetPosition: { x: 24, y: 2 },
        });
        await expect(
          page.getByRole("button", { name: "Undo move", exact: true }),
        ).toBeVisible();
      } else {
        await nav
          .getByRole("button", { name: "Actions for Axle", exact: true })
          .click();
        await page
          .getByRole("menuitem", { name: "Move placement", exact: true })
          .click();
        const dialog = page.getByRole("dialog", {
          name: "Move placement",
          exact: true,
        });
        await dialog
          .getByLabel("Parent subassembly", { exact: true })
          .selectOption(rotor);
        const position = dialog.getByLabel("Position", { exact: true });
        await position.selectOption(bearing);
        await dialog.getByLabel("Quantity", { exact: true }).fill("3");
        await dialog
          .getByRole("button", { name: "Save location", exact: true })
          .click();
        await expect(dialog).toBeHidden();
      }
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({ parentId: rotor, beforeId: bearing });
      const after = await state();
      expect(order(after.occurrences)).toEqual([seal, axle, bearing]);
      expect(after.occurrences.find((row) => row.id === axle).quantity).toBe(
        width === 1440 ? 1 : 3,
      );
      for (const original of before.occurrences) {
        if (original.id !== axle && original.parent_id !== rotor)
          expect(
            after.occurrences.find((row) => row.id === original.id),
          ).toEqual(original);
      }
      if (width === 1440) {
        await page
          .getByRole("button", { name: "Undo move", exact: true })
          .click();
        await expect(page.locator("[data-notice]")).toContainText(
          "Move undone.",
        );
        expect((await state()).occurrences).toEqual(before.occurrences);
      } else {
        await page.reload();
        await openProjectNavigation(page);
        await expect(row(axle)).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBe(0);
      }
    },
  );
}

test("the standalone part tree isolates one occurrence and edits its BOM on desktop and mobile", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  const { state } = await fixture({ request, context, baseURL });
  const before = await state();
  const part = before.libraryItems.find((row) => row.name === "Drive");
  const parent = part.occurrenceId;
  const find = (name, parentId) =>
    before.occurrences.find(
      (row) =>
        row.parent_id === parentId &&
        before.items.some((i) => i.id === row.item_id && i.name === name),
    ).id;
  const washer = find("Washer 10", parent),
    rotor = find("Rotor", parent),
    bearing = find("Bearing", rotor),
    seal = find("Seal", rotor);
  const children = async () =>
    (await state()).occurrences
      .filter((r) => r.parent_id === rotor && !r.removed_at)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((r) => r.id);
  await page.goto("/project.html?partId=" + part.partId + "&from=parts");
  const nav = page.locator(".component-tree");
  await expect(nav).toBeVisible();
  const row = (id) => nav.locator('[data-component-id="' + id + '"]');
  await expect(nav.locator("[data-component-id]")).toHaveCount(7);
  await expect(nav).not.toContainText("Axle");
  await expect(
    row(parent).getByRole("button", { name: /Move or edit/ }),
  ).toHaveCount(0);
  await expect(row(washer).getByRole("link")).toHaveAttribute(
    "href",
    /project.html\?partId=.*&from=parts/,
  );
  await row(rotor)
    .getByRole("button", { name: /Collapse/ })
    .click();
  await expect(row(seal)).toBeHidden();
  await row(rotor)
    .getByRole("button", { name: /Expand/ })
    .click();
  await row(washer).dragTo(row(bearing), { targetPosition: { x: 54, y: 1 } });
  const undo = page.getByRole("button", { name: "Undo move", exact: true });
  await expect(undo).toBeVisible();
  expect(await children()).toEqual([seal, washer, bearing]);
  await undo.click();
  await expect(page.locator("[data-notice]")).toContainText("Move undone.");
  expect((await state()).occurrences).toEqual(before.occurrences);

  await page.setViewportSize({ width: 390, height: 960 });
  const edit = row(washer).getByRole("button", { name: /Move or edit/ });
  await edit.click();
  await nav.getByLabel("Parent assembly", { exact: true }).selectOption(rotor);
  await nav.getByLabel("Position", { exact: true }).selectOption(bearing);
  await nav.getByLabel("Quantity per parent", { exact: true }).fill("4");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await nav
    .getByRole("button", { name: "Save component", exact: true })
    .click();
  await expect(row(washer)).toContainText("× 4");
  expect(await children()).toEqual([seal, washer, bearing]);
  await edit.click();
  await nav
    .getByRole("button", { name: "Remove from assembly", exact: true })
    .click();
  await nav
    .getByRole("button", { name: "Confirm removal", exact: true })
    .click();
  await expect(row(washer)).toHaveCount(0);
  expect(await children()).toEqual([seal, bearing]);
  const after = await state();
  const washerItem = before.occurrences.find(
    (row) => row.id === washer,
  ).item_id;
  expect(
    after.occurrences.some(
      (row) => row.item_id === washerItem && !row.removed_at,
    ),
  ).toBe(true);
});

test("removing a unique child from a standalone part detaches the component and keeps both records", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL).origin;
  const [name, value] = (
    await (await request.post("/__test__/reset?engine=1")).json()
  ).cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  async function post(path, data) {
    const response = await context.request.post(path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const parent = await post("/api/project-engine/library", {
    expectedRevision: null,
    details: { name: "Gear box" },
  });
  const base = "/api/project-engine/projects/" + parent.projectId;
  const child = await post(base + "/items", {
    expectedRevision: parent.revision,
    details: { name: "Input gear" },
    parentId: parent.occurrenceId,
    autoAssembly: true,
  });
  const state = async () => (await context.request.get(base + "/state")).json();
  const before = await state();
  expect(before.librarySpace).toBe(true);
  const original = before.libraryItems.find((r) => r.itemId === parent.itemId);
  await page.goto("/project.html?partId=" + original.partId + "&from=parts");
  const nav = page.locator(".component-tree");
  const kind = page
    .locator('[data-section="details"] .ui-field-row')
    .filter({ hasText: "Type" })
    .first()
    .locator(".ui-field-row__value");
  await expect(kind).toHaveText("Assembly");
  await nav.getByRole("button", { name: /Move or edit .*Input gear/ }).click();
  await nav
    .getByRole("button", { name: "Remove from assembly", exact: true })
    .click();
  await expect(nav).toContainText("standalone part");
  await nav
    .getByRole("button", { name: "Confirm removal", exact: true })
    .click();
  const undo = page.getByRole("button", { name: "Undo move", exact: true });
  await expect(undo).toBeVisible();
  await expect(nav).toHaveCount(0);
  await expect(kind).toHaveText("Component");
  const detached = await state();
  expect(
    detached.occurrences.find((r) => r.id === child.occurrenceId),
  ).toMatchObject({ parent_id: null, removed_at: null });
  expect(
    detached.libraryItems.find((r) => r.itemId === child.itemId),
  ).toMatchObject({ archived: false, occurrenceId: child.occurrenceId });
  expect(
    detached.libraryItems.find((r) => r.itemId === parent.itemId).part_number,
  ).toBe(original.part_number);
  await undo.click();
  await expect(nav).toContainText("Input gear");
  await expect(kind).toHaveText("Assembly");
  expect((await state()).occurrences).toEqual(before.occurrences);
});
