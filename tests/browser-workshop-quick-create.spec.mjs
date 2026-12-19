import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const link = (root, name) => root.getByRole("link", { name, exact: true });
const detail = (page) => page.locator("#workshop-detail");
const catalog = async (page) =>
  (await page.request.get("/api/workshop")).json();

test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { url: baseURL, name, value, httpOnly: true, sameSite: "Strict" },
  ]);
});

test("Workshop and old product bookmarks open the same New item form with the correct family", async ({
  page,
}) => {
  await page.goto("/workshop.html");
  const newItem = link(page, "New item");
  await expect(newItem).toHaveAttribute("href", "/items.html?new=workshop");
  await newItem.click();
  const editor = page.getByRole("dialog", { name: "New item", exact: true });
  const picker = editor.getByLabel("Workshop family", { exact: true });
  await expect(editor.getByLabel("Include in Workshop")).toBeChecked();
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue("");

  for (const familyId of ["", "f-resistor"]) {
    const prefix = familyId ? "family=" + familyId + "&" : "";
    await page.goto("/workshop.html?" + prefix + "new=product");
    await expect(editor.getByLabel("Include in Workshop")).toBeChecked();
    await expect(picker).toBeEnabled();
    await expect(picker).toHaveValue(familyId);
    await expect(page).toHaveURL(/\/items\.html$/);
  }
  expect((await catalog(page)).products).toHaveLength(0);
});

test("A Workshop item retains the full product editor and its saved details when unlisted and relisted", async ({
  page,
}) => {
  await page.goto("/workshop.html?family=f-resistor");
  const newItem = link(page, "New item");
  await expect(newItem).toHaveAttribute(
    "href",
    "/items.html?new=workshop&family=f-resistor",
  );
  await expect(button(page, "Add product")).toHaveCount(0);
  await newItem.click();
  const editor = page.getByRole("dialog", { name: "New item", exact: true });
  await expect(
    editor.getByLabel("Workshop family", { exact: true }),
  ).toHaveValue("f-resistor");
  await editor
    .getByLabel("Part Name (Specific)", { exact: true })
    .fill("Sense resistor");
  await editor
    .getByLabel("Manufacturer part number", { exact: true })
    .fill("R100");
  await button(editor, "Create item").click();
  const main = detail(page);
  await expect(button(main, "Edit product")).toBeVisible();
  const productUrl = page.url();
  const id = new URL(productUrl).searchParams.get("product");
  expect(id).toBeTruthy();
  await expect(link(main, "Remove from Workshop")).toHaveAttribute(
    "href",
    "/items.html?membership=" + id,
  );
  await expect(
    main.getByRole("region", { name: "Product photos", exact: true }),
  ).toBeVisible();
  await button(main, "Edit product").click();
  await expect(
    main.getByText("Find product specs with AI", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByLabel("Manufacturer part number", { exact: true }),
  ).toHaveValue("R100");
  await button(main, "Add supplier link").click();
  await main.getByLabel("Supplier", { exact: true }).fill("Bench supply");
  await main.getByLabel("Supplier part number", { exact: true }).fill("EX-1");
  await button(main, "Save product").click();
  await expect(main).toContainText("Bench supply");
  const listing = page.getByRole("dialog", {
    name: "Workshop listing",
    exact: true,
  });
  for (const listed of [true, false]) {
    await link(
      main,
      listed ? "Remove from Workshop" : "Add to Workshop",
    ).click();
    const include = listing.getByLabel("Include in Workshop");
    await expect(include).toBeChecked({ checked: listed });
    await include.setChecked(!listed);
    await button(listing, "Save").click();
    await expect(listing).toBeHidden();
    expect((await catalog(page)).products).toHaveLength(listed ? 0 : 1);
    await page.goto(productUrl);
    await expect(main).toContainText("Bench supply");
    if (listed) {
      await expect(main).toContainText("Hidden from the Workshop catalog");
      await page
        .getByLabel("Search families & products")
        .fill("Sense resistor");
      await expect(page.locator("#family-list")).toContainText(
        "No matching families",
      );
    }
  }
  await expect(link(main, "Remove from Workshop")).toBeVisible();
  await button(main, "Archive product").click();
  await button(page.getByRole("dialog"), "Archive product").click();
  await expect(button(main, "Restore product")).toBeVisible();
  await expect(link(main, "Remove from Workshop")).toHaveCount(0);
  await expect(link(main, "Add to Workshop")).toHaveCount(0);
});

test("New family opens directly on a phone, protects unsaved edits and updates the next item link", async ({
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
  await page.goto("/workshop.html?new=family");
  const main = detail(page);
  const name = main.getByLabel("Family name", { exact: true });
  await name.fill("Workshop jigs");
  const newItem = link(page, "New item");
  await expect(newItem).toHaveAttribute("href", "/items.html?new=workshop");
  await newItem.click();
  const prompt = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  await button(prompt, "Cancel").click();
  await expect(name).toHaveValue("Workshop jigs");
  await button(main, "Save family").click();
  await expect(
    main.getByRole("heading", { name: "Workshop jigs", exact: true }),
  ).toBeVisible();
  const family = (await catalog(page)).families.find(
    (row) => row.name === "Workshop jigs",
  );
  await expect(newItem).toHaveAttribute(
    "href",
    "/items.html?new=workshop&family=" + family.id,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
