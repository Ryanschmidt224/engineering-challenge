import { expect, test } from "@playwright/test";

for (const width of [1440, 390, 320]) {
  test(
    "Main navigation keeps the production workspaces, Parts and Knowledge reachable at " +
      width,
    async ({ page, context, request, baseURL }, testInfo) => {
      test.slow();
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
      const pins = nav("Pinned pages");
      const orderLabel = "Quote / Order",
        makeLabel = "Manufacture / Assemble",
        shipLabel = "Ship / Invoice";
      async function resource(name) {
        await main.getByRole("button", { name: "Resources" }).click();
        await link(
          page.getByRole("dialog", { name: "Resources" }),
          name,
        ).click();
      }
      async function check(pageName, section, subnav = pageName) {
        await expect(main.getByRole("link")).toHaveText([
          orderLabel,
          makeLabel,
          shipLabel,
        ]);
        await expect(main.locator('[aria-current="page"]')).toHaveText(
          {
            Orders: orderLabel,
            Parts: "Resources",
            Knowledge: "Resources",
            Manufacture: makeLabel,
          }[pageName] || pageName,
        );
        if (section) {
          await expect(nav(subnav).locator('[aria-current="page"]')).toHaveText(
            section,
          );
        } else
          await expect(page.locator("[data-section-nav]:visible")).toHaveCount(
            0,
          );
        for (const bar of section ? [main, nav(subnav)] : [main]) {
          const box = await bar.boundingBox();
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          expect(
            await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
        }
      }
      await page.goto("/items.html");
      await check("Parts", "All parts");
      for (const [label, target] of [
        [orderLabel, "order-overview"],
        [makeLabel, "production-overview"],
        [shipLabel, "shipping"],
      ]) {
        await expect(link(main, label)).toHaveAttribute(
          "href",
          "/inventory.html#" + target,
        );
      }
      const parts = nav("Parts");
      await expect(parts.getByRole("link")).toHaveText([
        "All parts",
        "Catalog",
      ]);
      await link(parts, "Catalog").click();
      await check("Parts", "Catalog");
      await expect(page.locator("#category-tree")).toBeAttached();
      await expect(page.locator("#catalog-search")).toBeEditable();
      await expect(
        page.locator("#family-list .family-card").first(),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Export catalog" }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("workshop-" + width + ".png"),
      });
      await link(main, orderLabel).click();
      const orders = nav("Orders");
      await check("Orders", "Overview");
      await expect(page.locator(".workflow-board")).toBeVisible();
      await expect(orders.getByRole("link")).toHaveText([
        "Overview",
        "Quotes",
        "Customer orders",
        "Internal orders",
        "Vendor quotes",
        "Purchase orders",
        "Receiving",
      ]);
      for (const [title, hash] of [
        ["Quotes", "quotes"],
        ["Internal orders", "internal-orders"],
        ["Purchase orders", "orders"],
        ["Receiving", "receiving"],
        ["Customer orders", "customer-orders"],
        ["Purchase orders", "orders"],
      ]) {
        await link(orders, title).click();
        await expect(page).toHaveURL("/inventory.html#" + hash);
        await check("Orders", title);
      }
      await expect(page.locator("#orders")).toBeVisible();
      await link(main, orderLabel).click();
      await check("Orders", "Overview");
      await link(orders, "Customer orders").click();
      await page
        .getByRole("link", { name: "Open inventory", exact: true })
        .click();
      await check(makeLabel, "Inventory");
      await expect(page.locator("#stock")).toBeVisible();
      await page.goBack();
      await check("Orders", "Customer orders");
      await page.goBack();
      await check("Orders", "Overview");
      await page.goBack();
      await check("Orders", "Purchase orders");
      await link(main, makeLabel).click();
      await check(makeLabel, "Overview");
      await page.goto("/inventory.html#planning");
      await check(makeLabel, "Supply planning");
      await page.goBack();
      await check(makeLabel, "Overview");
      await link(pins, "Parts").click();
      await check("Parts", "All parts");
      await link(main, makeLabel).click();
      await link(nav(makeLabel), "Work orders").click();
      await expect(nav("Work Orders").getByRole("link")).toHaveCount(4);
      await expect(
        nav("Work Orders").locator('[aria-current="page"]'),
      ).toHaveText(/^Open/);
      await link(nav("Work Orders"), "Engineering").click();
      await check("Manufacture", "Engineering", "Work Orders");
      await link(nav("Work Orders"), "Open").click();
      await check(makeLabel, "Work orders");
      await link(main, shipLabel).click();
      await check(shipLabel, "Overview");
      await expect(page.locator(".workflow-board")).toBeVisible();
      for (const title of [
        "Ready to ship",
        "Shipments",
        "Invoices",
        "Outstanding payments",
      ]) {
        await link(nav(shipLabel), title).click();
        await check(shipLabel, title);
      }
      await resource("Knowledge");
      await link(nav("Knowledge"), "Software").click();
      await check("Knowledge", "Software");
      await expect(
        page.getByRole("heading", { name: "LabelingSchmidt" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "SnippingSchmidt" }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
      await resource("Knowledge");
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
      await link(pins, "Parts").click();
      await check("Parts", "All parts");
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

test("Disabling inventory and production hides the shop and keeps vendor purchasing available", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const endpoint = "/api/project-engine/settings";
  const current = await (await context.request.get(endpoint)).json();
  const saved = await context.request.patch(endpoint, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      expectedRevision: current.revision,
      value: {
        ...current,
        showInventory: false,
        showProduction: false,
        showPurchasing: true,
      },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const main = page.getByRole("navigation", { name: "Main navigation" });
  for (const path of [
    "/items.html",
    "/workshop.html",
    "/tasks.html",
    "/inventory.html#orders",
    "/website-settings.html",
    "/software.html",
    "/knowledge.html",
    "/calculators.html",
    "/project-signin.html",
    "/project.html",
  ]) {
    await page.goto(path);
    await expect(main.getByRole("link")).toHaveText(["Quote / Order"]);
    await expect(
      main.getByRole("link", { name: "Quote / Order", exact: true }),
    ).toHaveAttribute("href", "/inventory.html#orders");
    if (path === "/inventory.html#orders") {
      await expect(
        page
          .getByRole("navigation", { name: "Orders", exact: true })
          .getByRole("link"),
      ).toHaveText(["Purchase orders", "Receiving"]);
    }
    if (path === "/items.html") {
      const parts = page.getByRole("navigation", {
        name: "Parts",
        exact: true,
      });
      await expect(parts.getByRole("link")).toHaveText([
        "All parts",
        "Catalog",
      ]);
    }
  }
});
