import { expect, test } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";

async function createProject({ context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  let expectedRevision = null;
  async function write(path, data) {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const result = await response.json();
    expectedRevision = result.revision;
    return result;
  }
  const add = (name, part_number, parentId = null, is_assembly = false) =>
    write("/items", {
      parentId,
      assignNumber: false,
      details: { name, part_number, is_assembly },
    });
  await write("", { name: "Tree search" });
  // A prefix match precedes an exact match in the original tree order.
  await add("Drive pin", "NR1234");
  const drive = await add("Drive", "A1", null, true);
  const carrier = await add("Front carrier", "A2", drive.occurrenceId, true);
  const front = await add("Bearing holder", "NR123", carrier.occurrenceId);
  const rearCarrier = await add("Rear carrier", "A3", null, true);
  const rear = await write("/items/" + front.itemId + "/placements", {
    parentId: rearCarrier.occurrenceId,
  });
  return { project, front, rear };
}

for (const width of [1440, 390]) {
  test(
    "feature tree search reveals the selected placement, including collapsed branches at " +
      width +
      "px",
    async ({ page, context, request, baseURL }) => {
      await page.setViewportSize({ width, height: 960 });
      const { project, front, rear } = await createProject({
        context,
        request,
        baseURL,
      });
      await page.goto("/project.html?project=" + project);
      await openProjectNavigation(page);
      const tree = page.getByRole("navigation", { name: "Feature tree" });
      const search = tree.getByRole("combobox", {
        name: "Search feature tree",
      });
      const results = tree.getByRole("option");
      const row = (item) =>
        tree.locator('[data-occurrence-id="' + item.occurrenceId + '"]');
      for (const name of ["Front carrier", "Drive", "Rear carrier"])
        await tree
          .getByRole("button", { name: "Collapse " + name, exact: true })
          .click();
      await expect(row(front)).toBeHidden();
      await expect(row(rear)).toBeHidden();

      await search.fill("NR999");
      await expect(tree.getByText("No matching parts.")).toBeVisible();
      await search.press("Escape");
      await expect(search).toHaveValue("");
      await expect(tree.getByText("No matching parts.")).toBeHidden();
      await expect(row(front)).toBeHidden();

      async function expectSelection(item) {
        await expect(page).toHaveURL(
          (url) =>
            url.searchParams.get("item") === item.itemId &&
            url.searchParams.get("occurrence") === item.occurrenceId,
        );
        await openProjectNavigation(page);
        await expect(row(item)).toBeVisible();
        await expect(row(item)).toHaveAttribute("aria-current", "true");
        await expect(search).toHaveValue("");
        await expect(results).toHaveCount(0);
      }
      await search.fill("nr123");
      await expect(results.first()).toContainText("NR123 - Bearing holder");
      await expect(results.first()).toContainText("Drive");
      await expect(results.first()).toContainText("Front carrier");
      await search.press("Enter");
      await expectSelection(front);
      await expect(row(rear)).toBeHidden();

      await search.fill("HolD");
      await expect(results).toHaveCount(2);
      await search.press("ArrowDown");
      await expect(tree.getByRole("option", { selected: true })).toContainText(
        "Rear carrier",
      );
      await search.press("Enter");
      await expectSelection(rear);
      await expect(row(front)).toHaveAttribute("aria-current", "false");

      await search.fill("nr123 bear");
      await results.filter({ hasText: "Front carrier" }).click();
      await expectSelection(front);
      await expect(row(rear)).toHaveAttribute("aria-current", "false");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
    },
  );
}
