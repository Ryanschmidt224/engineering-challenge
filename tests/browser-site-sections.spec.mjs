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
      const resources = page.getByRole("button", {
        name: "Resources",
        exact: true,
      });
      const orderLabel = "Quotes & Orders",
        makeLabel = "Manufacture / Assemble",
        shipLabel = "Ship / Invoice";
      async function openResources() {
        await resources.click();
        return page.getByRole("dialog", { name: "Resources" });
      }
      async function overview(hash, label) {
        const dialog = await openResources();
        await dialog.locator('a[href="/inventory.html#' + hash + '"]').click();
        await expect(page).toHaveURL("/inventory.html#" + hash);
        await expect(link(main, label)).toHaveAttribute("aria-current", "page");
        await expect(page.locator(".workflow-board")).toBeVisible();
      }
      async function openPinnedParts() {
        let scope = page;
        if (width <= 750) {
          await page
            .getByRole("button", { name: "Edit pins", exact: true })
            .click();
          scope = page.getByRole("dialog", { name: "Edit pins", exact: true });
        }
        await link(
          scope.getByRole("navigation", { name: "Pinned pages" }),
          "Parts",
        ).click();
      }
      async function check(pageName, section, subnav = pageName) {
        await expect(main.getByRole("link")).toHaveText([
          orderLabel,
          makeLabel,
          shipLabel,
        ]);
        if (["Parts", "Knowledge"].includes(pageName)) {
          await expect(resources).toHaveAttribute("aria-current", "page");
          await expect(main.locator('[aria-current="page"]')).toHaveCount(0);
        } else {
          await expect(main.locator('[aria-current="page"]')).toHaveText(
            { Orders: orderLabel, Manufacture: makeLabel }[pageName] ||
              pageName,
          );
        }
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
        [orderLabel, "quotes"],
        [makeLabel, "manufacturing"],
        [shipLabel, "ready-to-ship"],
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
      await check("Orders", "Quotes");
      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading).toHaveText("Quotes");
      await expect(
        page.getByRole("searchbox", { name: "Search quotes" }),
      ).toBeEditable();
      expect((await orders.boundingBox()).y).toBeLessThan(
        (await heading.boundingBox()).y,
      );
      await expect(orders.getByRole("link")).toHaveText([
        "Quotes",
        "Customer orders",
        "Internal orders",
        "Purchase orders",
        "Receiving",
      ]);
      const quoteTab = (name) => page.getByRole("tab", { name, exact: true });
      const customer = "Quotes for customers",
        vendor = "Quote requests to vendors";
      const tabs = page.getByRole("tablist").filter({ has: quoteTab(vendor) });
      await expect(tabs.getByRole("tab")).toHaveCount(2);
      for (const [name, empty, action, filter] of [
        [
          customer,
          "No open customer quotes.",
          "New customer quote",
          "Quote view",
        ],
        [
          vendor,
          "No open requests for vendor pricing.",
          "Request vendor pricing",
          "Request view",
        ],
      ]) {
        if (name === vendor) await quoteTab(vendor).click();
        await expect(quoteTab(name)).toHaveAttribute("aria-selected", "true");
        const list = page.getByRole("region", { name, exact: true });
        await expect(
          page.getByRole("region", {
            name: name === vendor ? customer : vendor,
            exact: true,
          }),
        ).toBeHidden();
        await expect(
          list
            .getByRole("combobox", { name: filter, exact: true })
            .locator("option:checked"),
        ).toHaveText("Open (0)");
        await expect(list.getByText(empty, { exact: true })).toBeVisible();
        await expect(link(list, action)).toBeVisible();
        await expect
          .poll(() => tabs.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(1);
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            ),
          )
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: testInfo.outputPath(
            (name === vendor ? "requests-" : "quotes-") + width + ".png",
          ),
        });
      }
      // A saved vendor shortcut must still select the right child after a reload.
      await expect(page).toHaveURL("/inventory.html?rfq=#quotes");
      await page.reload();
      await check("Orders", "Quotes");
      await expect(heading).toHaveText(vendor);
      await expect(quoteTab(vendor)).toHaveAttribute("aria-selected", "true");
      await expect(
        page.getByRole("searchbox", { name: "Search RFQs" }),
      ).toBeEditable();
      await expect(
        page.getByRole("searchbox", { name: "Search quotes" }),
      ).toHaveCount(0);
      await quoteTab(customer).click();
      await expect(page).toHaveURL("/inventory.html#quotes");
      await expect(
        page.getByRole("searchbox", { name: "Search quotes" }),
      ).toBeEditable();
      for (const [title, target] of [
        ["Quotes", "#quotes"],
        ["Internal orders", "#internal-orders"],
        ["Purchase orders", "#orders"],
        ["Receiving", "#receiving"],
        ["Customer orders", "#customer-orders"],
        ["Purchase orders", "#orders"],
      ]) {
        await link(orders, title).click();
        await expect(page).toHaveURL("/inventory.html" + target);
        await check("Orders", title);
        await expect(heading).toHaveText(title);
      }
      await expect(page.locator("#orders")).toBeVisible();
      await overview("order-overview", orderLabel);
      await expect(link(main, orderLabel)).toHaveAttribute(
        "href",
        "/inventory.html#orders",
      );
      await link(orders, "Customer orders").click();
      await page
        .getByRole("link", { name: "Open inventory", exact: true })
        .click();
      await check(makeLabel, "Inventory");
      await expect(page.locator("#stock")).toBeVisible();
      await page.goBack();
      await check("Orders", "Customer orders");
      await page.goBack();
      await expect(page).toHaveURL("/inventory.html#order-overview");
      await expect(page.locator(".workflow-board")).toBeVisible();
      await page.goBack();
      await check("Orders", "Purchase orders");
      await link(main, makeLabel).click();
      await check(makeLabel, "Inventory");
      await expect(nav(makeLabel).getByRole("link")).toHaveText([
        "Work orders",
        "Machining",
        "Assembly",
        "Inspection",
        "Inventory",
        "Supply planning",
        "Instructions",
      ]);
      await page.goto("/inventory.html#planning");
      await check(makeLabel, "Supply planning");
      await page.goBack();
      await check(makeLabel, "Inventory");
      await openPinnedParts();
      await check("Parts", "All parts");
      await expect(link(main, makeLabel)).toHaveAttribute(
        "href",
        "/inventory.html#stock",
      );
      await link(main, makeLabel).click();
      await check(makeLabel, "Inventory");
      for (const department of ["Machining", "Assembly"]) {
        await link(nav(makeLabel), department).click();
        await expect(page).toHaveURL(
          "/departments.html?department=" + department.toLowerCase(),
        );
        await check(makeLabel, department);
        await expect(heading).toHaveText(department);
      }
      await link(main, orderLabel).click();
      await check("Orders", "Purchase orders");
      await link(main, makeLabel).click();
      await check(makeLabel, "Assembly");
      await link(nav(makeLabel), "Work orders").click();
      await expect(nav("Work Orders").getByRole("link")).toHaveCount(4);
      await expect(
        nav("Work Orders").locator('[aria-current="page"]'),
      ).toHaveText(/^Open/);
      await link(nav("Work Orders"), "Engineering").click();
      await check("Manufacture", "Engineering", "Work Orders");
      await check(makeLabel, "Work orders");
      await link(nav("Work Orders"), "Open").click();
      await check(makeLabel, "Work orders");
      await overview("production-overview", makeLabel);
      await link(main, shipLabel).click();
      await check(shipLabel, "Ready to ship");
      const shippingTabs = [
        "Ready to ship",
        "Shipments",
        "Invoices",
        "Outstanding payments",
      ];
      await expect(nav(shipLabel).getByRole("link")).toHaveText(shippingTabs);
      for (const title of shippingTabs) {
        await link(nav(shipLabel), title).click();
        await check(shipLabel, title);
        await expect(heading).toHaveText(title);
      }
      await overview("shipping", shipLabel);
      await expect(link(main, shipLabel)).toHaveAttribute(
        "href",
        "/inventory.html#payments",
      );
      await link(await openResources(), "Knowledge").click();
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
      await link(await openResources(), "Knowledge").click();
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
      await openPinnedParts();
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
    await expect(main.getByRole("link")).toHaveText(["Quotes & Orders"]);
    await expect(
      main.getByRole("link", { name: "Quotes & Orders", exact: true }),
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
