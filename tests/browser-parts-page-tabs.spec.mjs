import { expect, test } from "@playwright/test";

const nav = (page) =>
  page.getByRole("navigation", { name: "Part views", exact: true });
const link = (page, name) => nav(page).getByRole("link", { name, exact: true });
const button = (area, name) => area.getByRole("button", { name, exact: true });

test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
});

test("Development keeps the Parts tabs and updates its design count without reloading", async ({
  page,
}) => {
  await page.goto("/items.html");
  await expect(link(page, "Development")).toHaveCount(0);
  await button(nav(page), "Collections").click();
  const development = link(page, "Development");
  await expect(development.locator("small")).toHaveText("0");
  await development.click();
  await expect(page).toHaveURL("/items.html?view=development");
  await expect(development).toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByLabel("List profile")).toBeVisible();
  await expect(development.locator("small")).toHaveText("0");
  const header = page.locator('#items-head th[data-field="number"]');
  const create = button(page, "New part");
  await expect(development).toHaveCSS("background-color", "rgb(251, 249, 244)");
  await expect(create).toBeHidden();
  await expect(header).toHaveCSS("background-color", "rgb(243, 237, 224)");
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await button(
    page.getByRole("group", { name: "Choose collection" }),
    "New standalone part",
  ).click();
  await page.getByLabel("Part Name (Specific)").fill("Fixture");
  await button(page, "Create part").click();
  await expect(development.locator("small")).toHaveText("1");
  await expect(page.locator(".dw-switch > button.dw-current")).toHaveCSS(
    "color",
    "rgb(115, 97, 73)",
  );
  const badge = page.locator("#items-list .part-dev-mark");
  await expect(badge).toHaveCSS("background-color", "rgb(255, 241, 207)");
  await expect(link(page, "Collections")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await link(page, "Part lists").click();
  await expect(page).toHaveURL("/items.html");
  await expect(button(nav(page), "All parts")).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const name of ["Assemblies", "My parts", "Components"])
    await expect(button(nav(page), name)).toHaveCount(0);
  // A draft in All parts must not switch the whole directory to Soft sand.
  await button(nav(page), "All parts").click();
  await expect(badge).toBeVisible();
  await expect(header).toHaveCSS("background-color", "rgb(223, 232, 243)");
  await expect(create).toHaveCSS("background-color", "rgb(36, 75, 122)");
});

test("Warehouse preserves the Parts context through family selection and a phone reload", async ({
  page,
}) => {
  await page.goto("/items.html");
  await link(page, "Warehouse").click();
  await expect(page).toHaveURL("/workshop.html?from=parts");
  const categories = link(page, "Warehouse");
  await expect(categories).toHaveAttribute("aria-current", "page");
  await page
    .locator("#family-list")
    .getByText("Resistor", { exact: true })
    .click();
  await expect(page).toHaveURL(/from=parts&family=f-resistor/);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(nav(page).getByLabel("List profile")).toBeVisible();
  await expect(categories).toHaveAttribute("aria-current", "page");
  await expect(link(page, "Part lists")).toHaveAttribute("href", "/items.html");
  await link(page, "Collections").click();
  await expect(page).toHaveURL("/items.html?view=collections");
  await expect(button(nav(page), "All collections")).toBeVisible();
  await page.goto("/workshop.html?family=f-resistor");
  await expect(
    page.getByRole("navigation", { name: "Part library views" }),
  ).toHaveCount(0);
  await expect(nav(page)).toHaveCount(0);
});
