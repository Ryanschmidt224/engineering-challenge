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
  const development = link(page, "Development");
  await expect(development.locator("small")).toHaveText("0");
  await development.click();
  await expect(page).toHaveURL("/items.html?view=development");
  await expect(development).toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByLabel("List profile")).toBeVisible();
  await expect(development.locator("small")).toHaveText("0");
  await button(page, "New part").click();
  await page.getByRole("menuitem", { name: "New standalone part" }).click();
  await page.getByLabel("Part Name (Specific)").fill("Fixture");
  await button(page, "Create part").click();
  await expect(development.locator("small")).toHaveText("1");
  await expect(link(page, "All parts")).toBeVisible();
  await link(page, "Assemblies").click();
  await expect(page).toHaveURL("/items.html?category=assemblies");
  await expect(button(nav(page), "Assemblies")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(development.locator("small")).toHaveText("1");
});

test("Categories & families preserves the Parts context through family selection and a phone reload", async ({
  page,
}) => {
  await page.goto("/items.html");
  await link(page, "Categories & families").click();
  await expect(page).toHaveURL("/workshop.html?from=parts");
  const categories = link(page, "Categories & families");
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
  ).toBeVisible();
  await expect(nav(page)).toHaveCount(0);
});
