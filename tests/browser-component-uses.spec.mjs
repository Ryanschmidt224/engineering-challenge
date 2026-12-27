import { test, expect } from "@playwright/test";
import { assemblyFixture } from "./helpers/assembly-config.mjs";

test("Contains and Used in trace real placements without multiplying copied subassemblies", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const f = await assemblyFixture({ request, context, baseURL });
  const newUse = async (parent, item, quantity) =>
    f.post("/library-items", {
      sourceProjectId: f.project,
      sourceItemId: item.itemId,
      sourceOccurrenceId: item.occurrenceId,
      parentId: parent.occurrenceId,
      build: { quantity },
    });
  const socket = await f.add("Drive socket", "S180", null, true);
  await newUse(socket, f.rail, 4);
  const panel = page.locator('[data-section="components"]');
  const choice = (name) => panel.getByRole("button", { name, exact: true });
  const list = panel.locator(".component-parents");
  const open = async (part) => {
    await page.goto(await f.href(part));
    await expect(panel).toBeVisible();
  };
  await open(f.actuator);
  await expect(choice("Contains (4)")).toHaveAttribute("aria-pressed", "true");
  await choice("Used in (1)").click();
  await expect(list).toContainText("3 per assembly");
  await expect(list.getByRole("link", { name: /P150/ })).toHaveAttribute(
    "href",
    /partId=/,
  );
  await choice("Contains (4)").click();
  await expect(panel.locator(".component-tree")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 820 });
  await open(f.rail);
  await expect(choice("Used in (2)")).toHaveAttribute("aria-pressed", "true");
  await expect(list.locator(".component-parent")).toHaveCount(2);
  await expect(list).toContainText("1 per assembly");
  await expect(list).toContainText("4 per assembly");
  await list.getByText("Higher assemblies (1)").click();
  await expect(list.getByRole("link", { name: /P150/ })).toBeVisible();
  await panel.screenshot({ path: info.outputPath("parents.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await list.getByRole("link", { name: /P150/ }).click();
  await expect(panel.locator(".component-tree")).toContainText("P150");
  await expect(choice("Used in (0)")).toHaveCount(1);
  await choice("Used in (0)").click();
  await expect(list).toContainText("No active parent assemblies.");
});
