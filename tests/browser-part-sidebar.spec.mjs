import { expect, test } from "@playwright/test";
import { assemblyFixture } from "./helpers/assembly-config.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const fits = async (page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

async function setup({ request, context, baseURL }) {
  const fixture = await assemblyFixture({ request, context, baseURL });
  const api = context.request;
  const get = async (path) => (await api.get(path)).json();
  const put = async (path, next) => {
    const { profiles, ...previous } = await get(path);
    const response = await api.put(path, {
      headers: { origin: new URL(baseURL).origin },
      data: { ...previous, ...next },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const { people, ownerPersonId } = await get("/api/team");
  const member = people.find((p) => !p.archived && p.id !== ownerPersonId);
  const unit = await fixture.href(fixture.unit);
  const housing = await fixture.href(fixture.housing);
  const id = (href) => new URL(href, baseURL).searchParams.get("partId");
  await put("/api/project-engine/part-organization", {
    collections: [
      {
        id: "spares",
        name: "Machine spares",
        description: "",
        partIds: [id(housing)],
      },
    ],
  });
  await put("/api/project-engine/my-parts?profile=" + member.id, {
    parts: [id(unit)],
    collections: ["spares"],
  });
  return { unit, housing, member };
}

test("The Parts sidebar stays beside the assembly tree and its children and opens the selected profile's collection", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { member } = await setup({ request, context, baseURL });
  const rail = page.locator("#parts-rail");
  const profile = rail.getByRole("combobox", { name: "List profile" });
  const rows = page.locator("#items-list [data-catalog-id]");
  const title = page.locator(".project-part-title");
  const tree = page.getByRole("navigation", { name: "Feature tree" });
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto("/items.html");
  await button(rail, "Assemblies").click();
  await rows.getByRole("link", { name: "P150", exact: true }).click();
  await expect(title).toContainText("Positioner");
  await expect(rail).toBeVisible();
  await expect(profile).toHaveValue("owner");
  await expect(button(rail, "Assemblies")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(button(rail, "My parts")).toBeVisible();
  await expect(rail.getByRole("link", { name: "My settings" })).toBeVisible();
  await expect(tree).toContainText("Actuator");
  const left = await rail.boundingBox();
  expect(left.x + left.width).toBeLessThanOrEqual((await tree.boundingBox()).x);
  await fits(page);
  await page.screenshot({ path: info.outputPath("assembly-sidebar.png") });
  await button(page, "Hide views").press("Enter");
  await expect(rail).toBeHidden();
  await expect(tree).toBeVisible();
  await button(page, "Browse parts").press("Enter");
  await expect(rail).toBeVisible();
  await tree
    .getByRole("link", { name: /Housing/ })
    .first()
    .click();
  await expect(title).toContainText("Housing");
  await expect(rail).toBeVisible();
  await profile.selectOption(member.id);
  const mine = rail.locator("#parts-my-collections");
  await expect(button(mine, "Machine spares")).toBeVisible();
  await expect(title).toContainText("Housing");
  await expect(profile).toHaveValue(member.id);
  const search = mine.getByRole("searchbox", { name: "Filter my collections" });
  await search.fill("P150");
  await expect(mine).toContainText("No matching collections.");
  await search.fill("H100");
  await expect(button(mine, "Machine spares")).toBeVisible();
  await page.screenshot({ path: info.outputPath("part-sidebar.png") });
  await button(mine, "Machine spares").press("Enter");
  await expect(page.locator("#parts-context")).toContainText("Machine spares");
  await expect(profile).toHaveValue(member.id);
  await expect(rows).toHaveText([/Housing/]);
});

test("Direct part links keep the phone editor full width and offer the same collection controls on demand", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { housing } = await setup({ request, context, baseURL });
  const rail = page.locator("#parts-rail");
  const title = page.locator(".project-part-title");
  await page.setViewportSize({ width: 390, height: 844 });
  // The phone only needs navigation data once the user opens the drawer.
  // A failed load must leave the part intact and be retryable in place.
  let reads = 0;
  await page.route("**/api/project-engine/library?navigation=1", (route) => {
    reads++;
    return reads === 1
      ? route.fulfill({ status: 503, json: { error: "Temporary outage" } })
      : route.continue();
  });
  await page.goto(housing);
  await expect(title).toContainText("Housing");
  await expect(button(page, "Browse parts")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(rail).toBeHidden();
  await fits(page);
  expect(reads).toBe(0);
  await button(page, "Browse parts").click();
  await expect(rail).toBeVisible();
  await expect(rail).toContainText("Part views unavailable.");
  await expect(title).toContainText("Housing");
  await button(rail, "Retry loading views").click();
  await expect(button(rail, "New collection")).toBeVisible();
  await expect(button(rail, "Individual parts")).toBeVisible();
  await fits(page);
  await page.screenshot({ path: info.outputPath("part-sidebar-phone.png") });
  await button(page, "Hide views").click();
  await expect(rail).toBeHidden();
  await expect(title).toContainText("Housing");
  await button(page, "Browse parts").click();
  await expect(button(rail, "Manage collections")).toBeVisible();
  expect(reads).toBe(2);
  await button(rail, "Manage collections").click();
  const editor = page.locator("#parts-organize");
  await expect(
    editor.getByRole("heading", { name: "Manage collections" }),
  ).toBeVisible();
  await expect(button(editor, "Actions for Machine spares")).toBeVisible();
  await fits(page);
});

test("Switching list profiles preserves a membership edit and sidebar shortcuts wait for the save", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { unit, member } = await setup({ request, context, baseURL });
  await page.goto(unit);
  const rail = page.locator("#parts-rail");
  const profile = rail.getByRole("combobox", { name: "List profile" });
  await expect(profile).toHaveValue("owner");
  const panel = page.locator('[data-section="collections-stock"]');
  await page.getByRole("tab", { name: "Collections", exact: true }).click();
  const checkbox = panel
    .locator(".ui-actions")
    .filter({ hasText: "Machine spares" })
    .getByRole("checkbox");
  await checkbox.check();
  await expect(panel).toContainText("Unsaved changes");
  await profile.selectOption(member.id);
  const shortcut = button(
    rail.locator("#parts-my-collections"),
    "Machine spares",
  );
  await expect(shortcut.locator("small")).toHaveText("1");
  await expect(checkbox).toBeChecked();
  // Changing whose shortcuts are displayed stays on the same page. Leaving
  // for a collection would drop the unsaved membership and must be blocked.
  const original = page.url();
  await shortcut.click();
  await expect(page).toHaveURL(original);
  await expect(checkbox).toBeChecked();
  await button(panel, "Save memberships").click();
  await expect(panel).toContainText("Memberships saved.");
  await expect(shortcut.locator("small")).toHaveText("2");
  await checkbox.uncheck();
  await button(panel, "Cancel changes").click();
  await expect(checkbox).toBeChecked();
  await expect(panel).not.toContainText("Unsaved changes");
  await shortcut.click();
  await expect(page.locator("#parts-context")).toContainText("Machine spares");
  const rows = page.locator("#items-list [data-catalog-id]");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Positioner" })).toHaveCount(1);
});
