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
