import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const detail = (page) => page.locator("#workshop-detail");
const launch = "/workshop.html?new=product";
const catalog = async (page) =>
  (await page.request.get("/api/workshop")).json();
test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { url: baseURL, name, value, httpOnly: true, sameSite: "Strict" },
  ]);
});

test("Workshop quick create uses the chosen active family and saves through the regular product editor", async ({
  page,
}) => {
  await page.goto(launch);
  const main = detail(page);
  const next = button(main, "Add product");
  await expect(next).toBeDisabled();
  await main.getByLabel("Workshop family").selectOption("f-resistor");
  await next.click();
  await expect(
    main.getByRole("heading", { name: "New product · Resistor" }),
  ).toBeVisible();
  await expect(main.getByLabel("Product name", { exact: true })).toHaveValue(
    "",
  );
  expect((await catalog(page)).products).toHaveLength(0);
  await main.getByLabel("Product name", { exact: true }).fill("Sense resistor");
  await button(main, "Save product").click();
  await expect(button(main, "Edit product")).toBeVisible();
  const { products } = await catalog(page);
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({
    name: "Sense resistor",
    family_id: "f-resistor",
  });
  const query = new URL(page.url()).searchParams;
  expect(query.get("product")).toBe(products[0].id);
  expect(query.has("new")).toBe(false);
  await page.goto("/workshop.html?product=" + products[0].id);
  await expect(
    main.getByRole("heading", { name: "Sense resistor", exact: true }),
  ).toBeVisible();
});

test("Workshop quick create handles no active families, then resumes the product draft after creating one", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 830 });
  await page.route(
    "**/api/workshop",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({
        response,
        json: {
          ...data,
          families: data.families.map((row) => ({ ...row, archived: 1 })),
        },
      });
    },
    { times: 1 },
  );
  await page.goto(launch);
  const main = detail(page);
  await expect(main.getByLabel("Workshop family")).toHaveCount(0);
  await button(main, "Create family").click();
  await main.getByLabel("Family name", { exact: true }).fill("Workshop jigs");
  await button(main, "Save family").click();
  await expect(
    main.getByRole("heading", { name: "New product · Workshop jigs" }),
  ).toBeVisible();
  await expect(main.getByLabel("Product name", { exact: true })).toBeVisible();
  await button(main, "Cancel").click();
  await expect(
    main.getByRole("heading", { name: "Workshop jigs", exact: true }),
  ).toBeVisible();
  expect((await catalog(page)).products).toHaveLength(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
