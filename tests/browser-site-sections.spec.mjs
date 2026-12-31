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
      const orderLabel = "Quotes & Orders",
        makeLabel = "Manufacture / Assemble",
        shipLabel = "Ship / Invoice";
      async function openResources() {
        await page.locator(".ui-site-account").click();
        await page.getByRole("menuitem", { name: "Resources" }).click();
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
          await page.locator(".ui-site-account").click();
          await page.getByRole("menuitem", { name: "Edit pins" }).click();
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
          "Parts & Inventory",
          "Knowledge",
        ]);
        if (pageName === "Orders" && section.endsWith(" orders"))
          subnav = "Order types";
        if (pageName === "Knowledge")
          subnav = ["Software", "Calculators"].includes(section)
            ? "Knowledge tools"
            : "Knowledge library";
        await expect(main.locator('[aria-current="page"]')).toHaveText(
          pageName === "Orders" ? orderLabel : pageName,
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
      await check("Parts & Inventory", "Parts");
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
      const parts = nav("Parts & Inventory");
      await expect(parts.getByRole("link")).toHaveText([
        "Parts",
        "Inventory",
        "Part library",
      ]);
      await expect(page.locator(".ui-workflow .ui-view-tabs")).toHaveCount(0);
      for (const path of [
        "/items.html?view=collections",
        "/workshop.html?from=parts",
      ]) {
        await page.goto(path);
        await check("Parts & Inventory", "Parts");
        await expect(page.locator(".ui-workflow .ui-view-tabs")).toHaveCount(0);
      }
      await link(parts, "Part library").click();
      await expect(page).toHaveURL("/workshop.html");
      await expect(nav("Part library views").getByRole("link")).toHaveText([
        "Catalog",
        "Collections",
      ]);
      await check("Parts & Inventory", "Catalog", "Part library views");
      const catalogHeader = page.locator(".workshop-heading");
      await expect(
        catalogHeader.getByRole("heading", {
          name: "Categories & families",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        catalogHeader.getByRole("link", { name: "Parts", exact: true }),
      ).toHaveCount(0);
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
      const collections = link(nav("Part library views"), "Collections");
      await expect(collections).toHaveAttribute(
        "href",
        "/items.html?collections=manage",
      );
      await collections.click();
      await check("Parts & Inventory", "Collections", "Part library views");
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
        "Orders",
        "Receiving",
      ]);
      const quoteTab = (name) => page.getByRole("tab", { name, exact: true });
      const customer = "Quotes for customers",
        vendor = "Quote requests to vendors";
      const tabs = page.getByRole("tablist").filter({ has: quoteTab(vendor) });
      await expect(tabs.getByRole("tab")).toHaveCount(2);
      for (const [name, empty, filter] of [
        [customer, "No quotes in process.", "Quote view"],
        [vendor, "No open requests for vendor pricing.", "Request view"],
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
        ).toHaveText("All in process");
        await expect(list.getByText(empty, { exact: true })).toBeVisible();
        const stages = page.getByRole("group", { name: "Quote stage" });
        await expect(link(stages, "New")).toHaveAttribute(
          "href",
          name === vendor
            ? "/inventory.html?rfq=new#quotes"
            : "/inventory.html?quote=new#quotes",
        );
        const active = stages.getByRole("button", {
          name: "In process",
          exact: true,
        });
        await expect(active).toHaveAttribute("aria-pressed", "true");
        await stages
          .getByRole("button", { name: "Complete", exact: true })
          .click();
        await expect(
          list.getByText(
            name === vendor ? "No completed requests." : "No completed quotes.",
          ),
        ).toBeVisible();
        await active.click();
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
        if (title.endsWith(" orders")) {
          if (!(await nav("Order types").isVisible()))
            await link(orders, "Orders").click();
          await expect(nav("Order types").getByRole("link")).toHaveText([
            "Customer orders",
            "Internal orders",
            "Purchase orders",
          ]);
          if (title !== "Customer orders")
            await link(nav("Order types"), title).click();
        } else await link(orders, title).click();
        await expect(page).toHaveURL("/inventory.html" + target);
        await check("Orders", title);
        await expect(heading).toHaveText(
          title === "Shipping" ? "Ready to ship" : title,
        );
      }
      await expect(page.locator("#orders")).toBeVisible();
      await overview("order-overview", orderLabel);
      await expect(link(main, orderLabel)).toHaveAttribute(
        "href",
        "/inventory.html#orders",
      );
      await link(orders, "Orders").click();
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page
        .getByRole("link", { name: "Open inventory", exact: true })
        .click();
      await check("Parts & Inventory", "Inventory");
      await expect(page.locator("#stock")).toBeVisible();
      await page.goBack();
      await check("Orders", "Customer orders");
      await page.goBack();
      await expect(page).toHaveURL("/inventory.html#order-overview");
      await expect(page.locator(".workflow-board")).toBeVisible();
      await page.goBack();
      await check("Orders", "Purchase orders");
      await link(main, makeLabel).click();
      await check(makeLabel, "Manufacture");
      await expect(nav(makeLabel).getByRole("link")).toHaveText([
        "Manufacture",
        "Assemble",
      ]);
      await page.goto("/inventory.html#planning");
      await check("Parts & Inventory", "Supply planning", "Inventory views");
      await page.goBack();
      await check(makeLabel, "Manufacture");
      await link(nav(makeLabel), "Assemble").click();
      await check(makeLabel, "Assemble");
      await openPinnedParts();
      await check("Parts & Inventory", "Parts");
      await link(main, makeLabel).click();
      await check(makeLabel, "Assemble");
      await link(nav(makeLabel), "Manufacture").click();
      await expect(nav("Work Orders").getByRole("link")).toHaveCount(3);
      if (width > 750) {
        const a = await link(main, makeLabel).boundingBox(),
          b = await link(nav(makeLabel), "Manufacture").boundingBox(),
          c = await link(nav(makeLabel), "Assemble").boundingBox();
        expect(
          Math.abs(a.x + a.width / 2 - (b.x + c.x + c.width) / 2),
        ).toBeLessThan(3);
      }
      await expect(
        nav("Work Orders").locator('[aria-current="page"]'),
      ).toHaveText(/In progress/);
      await overview("production-overview", makeLabel);
      await link(main, shipLabel).click();
      await check(shipLabel, "Shipping");
      const shippingTabs = ["Shipping", "Invoices", "Outstanding payments"];
      await expect(nav(shipLabel).getByRole("link")).toHaveText(shippingTabs);
      for (const title of shippingTabs) {
        await link(nav(shipLabel), title).click();
        await check(shipLabel, title);
        await expect(heading).toHaveText(
          title === "Shipping" ? "Ready to ship" : title,
        );
      }
      await overview("shipping", shipLabel);
      await expect(link(main, shipLabel)).toHaveAttribute(
        "href",
        "/inventory.html#payments",
      );
      await link(await openResources(), "Knowledge").click();
      await link(nav("Knowledge"), "Tools").click();
      await link(nav("Knowledge tools"), "Software").click();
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
        if (title === "Calculators") await link(knowledge, "Tools").click();
        else await link(nav("Knowledge library"), title).click();
        await check("Knowledge", title);
      }
      await openPinnedParts();
      await check("Parts & Inventory", "Parts");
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
    await expect(main.getByRole("link")).toHaveText([
      "Quotes & Orders",
      "Parts & Inventory",
      "Knowledge",
    ]);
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
        name: "Parts & Inventory",
        exact: true,
      });
      await expect(parts.getByRole("link")).toHaveText([
        "Parts",
        "Part library",
      ]);
      await expect(page.locator(".ui-workflow .ui-view-tabs")).toHaveCount(0);
    }
  }
});
