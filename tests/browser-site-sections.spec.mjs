import { expect, test } from "@playwright/test";

for (const width of [1440, 390, 320]) {
  test(
    "Four main tabs keep Workshop, inventory and Knowledge reachable at " +
      width,
    async ({ page, context, request, baseURL }, testInfo) => {
      await page.setViewportSize({ width, height: 890 });
      const { cookie } = await (
        await request.post("/__test__/reset?engine=1")
      ).json();
      const [name, value] = cookie.split("=");
      await context.addCookies([
        { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
      ]);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const nav = (name) => page.getByRole("navigation", { name, exact: true });
      const main = nav("Main navigation");
      const link = (area, name) =>
        area.getByRole("link", { name, exact: true });
      async function check(pageName, section) {
        await expect(main.getByRole("link")).toHaveText([
          "Parts",
          "Projects",
          "My Work",
          "Knowledge",
        ]);
        await expect(main.locator('[aria-current="page"]')).toHaveText(
          pageName,
        );
        if (section) {
          await expect(
            nav(pageName).locator('[aria-current="page"]'),
          ).toHaveText(section);
        } else await expect(page.locator("[data-section-nav]")).toHaveCount(0);
        for (const bar of section ? [main, nav(pageName)] : [main]) {
          const box = await bar.boundingBox();
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          expect(
            await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
        }
      }
      await page.goto("/items.html");
      await check("Parts", "All items");
      const parts = nav("Parts");
      await expect(parts.getByRole("link")).toHaveText([
        "All items",
        "Inventory",
        "Workshop",
        "Purchase orders",
      ]);
      await link(parts, "Workshop").click();
      await check("Parts", "Workshop");
      await expect(page.locator("#category-tree")).toBeAttached();
      await expect(page.locator("#catalog-search")).toBeEditable();
      await expect(
        page.locator("#family-list .family-card").first(),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Export Workshop" }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("workshop-" + width + ".png"),
      });
      await link(parts, "Purchase orders").click();
      await check("Parts", "Purchase orders");
      await expect(page.locator("#orders")).toBeVisible();
      await link(parts, "Inventory").click();
      await check("Parts", "Inventory");
      await expect(page.locator("#stock")).toBeVisible();
      await page.goBack();
      await check("Parts", "Purchase orders");
      await link(main, "Projects").click();
      await check("Projects");
      await link(main, "My Work").click();
      await check("My Work", "Tasks");
      await link(main, "Knowledge").click();
      await check("Knowledge", "All knowledge");
      await expect(
        page.getByRole("searchbox", { name: "Search all knowledge" }),
      ).toBeEditable();
      await page.screenshot({
        path: testInfo.outputPath("knowledge-" + width + ".png"),
      });
      const knowledge = nav("Knowledge");
      for (const title of ["Lessons learned", "Reference", "Calculators"]) {
        await link(knowledge, title).click();
        await check("Knowledge", title);
      }
      await link(main, "Parts").click();
      await check("Parts", "All items");
      const create = page.getByRole("button", {
        name: "New item",
        exact: true,
      });
      const search = page.getByRole("searchbox", { name: "Search items" });
      await expect(create).toBeEnabled();
      await expect(search).toBeEditable();
      const buttonBox = await create.boundingBox(),
        searchBox = await search.boundingBox();
      expect(buttonBox.x + buttonBox.width).toBeLessThan(searchBox.x);
      expect(Math.abs(buttonBox.y - searchBox.y)).toBeLessThan(1);
      expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: testInfo.outputPath("parts-" + width + ".png"),
      });
      await create.focus();
      await page.keyboard.press("Tab");
      await expect(search).toBeFocused();
      expect(errors).toEqual([]);
    },
  );
}
