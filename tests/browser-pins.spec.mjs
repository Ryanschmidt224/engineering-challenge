import { expect, test } from "@playwright/test";

const defaults = ["Tasks", "Parts", "Manufacture"];
const pins = (page) =>
  page.getByRole("navigation", { name: "Pinned pages" }).getByRole("link");
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const edit = async (page) => {
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Edit pins" }).click();
  return page.getByRole("dialog", { name: "Edit pins" });
};

test.beforeEach(async ({ context, request, baseURL, page }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  await page.goto("/items.html");
  await expect(pins(page)).toHaveText(defaults);
});

test("Parts views keep their own pins without a duplicate header row", async ({
  page,
}) => {
  const parts = page.getByRole("navigation", {
    name: "Parts & Inventory",
    exact: true,
  });
  const views = [
    ["Assemblies", "/items.html?category=assemblies"],
    ["Development", "/items.html?view=development"],
  ];
  const showPins = async () => {
    await page.locator(".ui-site-account").click();
    await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  };
  await showPins();
  await expect(button(page, "Unpin Parts")).toBeVisible();
  for (const [name, url] of views) {
    await page.goto(url);
    await showPins();
    await button(page, "Pin " + name).click();
    await expect(button(page, "Unpin " + name)).toBeEnabled();
  }
  await page.goto("/items.html");
  for (const [name, url] of views) {
    const pin = pins(page).filter({ hasText: name });
    await pin.click();
    await expect(page).toHaveURL(url);
    await expect(pin).toHaveAttribute("aria-current", "page");
    await expect(parts.locator("[aria-current]")).toHaveText("Parts");
    await expect(page.locator(".ui-workflow .ui-view-tabs")).toHaveCount(0);
  }
});

test("customer quotes and vendor requests can be pinned independently across page visits", async ({
  page,
}) => {
  const vendor = "Quote requests to vendors";
  const vendorTab = page.getByRole("tab", { name: vendor, exact: true });
  await page.goto("/inventory.html#quotes");
  await expect(vendorTab).toBeVisible();
  await expect(button(page, "Pin Quotes")).toBeHidden();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await button(page, "Pin Quotes").click();
  await expect(button(page, "Unpin Quotes")).toBeEnabled();
  await expect(pins(page)).toHaveText([...defaults, "Quotes"]);
  await button(page, "Pin " + vendor).click();
  await expect(pins(page)).toHaveText([...defaults, "Quotes", vendor]);
  await expect(page).toHaveURL("/inventory.html#quotes");
  await page.goto("/items.html");
  await pins(page).filter({ hasText: vendor }).click();
  await expect(page).toHaveURL("/inventory.html?rfq=#quotes");
  await expect(vendorTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("searchbox", { name: "Search RFQs" }),
  ).toBeEditable();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await button(page, "Unpin " + vendor).click();
  await expect(pins(page)).toHaveText([...defaults, "Quotes"]);
  await pins(page)
    .filter({ hasText: /^Quotes$/ })
    .click();
  await expect(page).toHaveURL(/\/inventory\.html#quotes$/);
  await button(page, "Unpin Quotes").click();
  await expect(pins(page)).toHaveText(defaults);
  await page.reload();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await expect(button(page, "Pin Quotes")).toBeEnabled();
  await expect(pins(page)).toHaveText(defaults);
});

test("saved vendor purchases and invoice links open the intended list even with no work", async ({
  page,
}) => {
  await page.goto("/inventory.html?queue=vendor-orders#customer-orders");
  await expect(
    page.getByRole("heading", { name: "Purchase orders", level: 1 }),
  ).toBeVisible();
  const vendor = "Purchase orders";
  const bills = "Invoices awaiting action";
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  await page.goto("/inventory.html#customer-orders");
  await expect(tab("Vendor purchase orders")).toHaveCount(0);
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await button(page, "Pin " + vendor).click();
  await expect(pins(page)).toHaveText([...defaults, vendor]);
  await expect(page).toHaveURL(/#customer-orders$/);
  await page.goto("/inventory.html?queue=invoice-actions#quotes");
  await expect(tab(bills)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("No invoices awaiting action.")).toBeVisible();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await button(page, "Pin " + bills).click();
  await expect(pins(page)).toHaveText([...defaults, vendor, bills]);
  await pins(page).filter({ hasText: vendor }).click();
  await expect(page).toHaveURL(/#orders$/);
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeVisible();
  await pins(page).filter({ hasText: bills }).click();
  await expect(tab(bills)).toHaveAttribute("aria-selected", "true");
});

test("third-tier quote tabs preserve independent searches and filters through keyboard and history navigation", async ({
  page,
}) => {
  await page.goto("/inventory.html#quotes");
  const customer = page.getByRole("tab", {
    name: "Quotes for customers",
    exact: true,
  });
  const vendor = page.getByRole("tab", {
    name: "Quote requests to vendors",
    exact: true,
  });
  const quotes = page.getByRole("searchbox", { name: "Search quotes" });
  const rfqs = page.getByRole("searchbox", { name: "Search RFQs" });
  const quoteView = page.getByRole("combobox", {
    name: "Quote view",
    exact: true,
  });
  const requestView = page.getByRole("combobox", {
    name: "Request view",
    exact: true,
  });
  await quotes.fill("Northline");
  await quoteView.selectOption({ label: "Drafts (0)" });
  await customer.press("ArrowRight");
  await expect(vendor).toHaveAttribute("aria-selected", "true");
  await expect(vendor).toBeFocused();
  await expect(page).toHaveURL("/inventory.html?rfq=#quotes");
  await expect(rfqs).toHaveValue("");
  await rfqs.fill("Heat treat");
  await requestView.selectOption({ label: "By vendor" });
  await vendor.press("ArrowLeft");
  await expect(customer).toHaveAttribute("aria-selected", "true");
  await expect(customer).toBeFocused();
  await expect(page).toHaveURL("/inventory.html#quotes");
  await expect(quotes).toHaveValue("Northline");
  await expect(quoteView.locator("option:checked")).toHaveText("Drafts (0)");
  await page.goBack();
  await expect(vendor).toHaveAttribute("aria-selected", "true");
  await expect(rfqs).toHaveValue("Heat treat");
  await expect(requestView.locator("option:checked")).toHaveText("By vendor");
  await page.goForward();
  await expect(customer).toHaveAttribute("aria-selected", "true");
  await expect(quotes).toHaveValue("Northline");
  await expect(quoteView.locator("option:checked")).toHaveText("Drafts (0)");
});

test("pin order and start page follow the signed-in account to another browser", async ({
  page,
  browser,
  baseURL,
}) => {
  test.slow();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Resources" }).click();
  const resources = page.getByRole("dialog", { name: "Resources" });
  await button(resources, "Pin Collections").click();
  await expect(button(resources, "Unpin Collections")).toBeVisible();
  await button(resources, "Edit pins").click();
  const picker = page.getByRole("dialog", { name: "Edit pins" });
  await button(picker, "Move Collections up").click();
  await button(picker, "Unpin Tasks").click();
  await picker.getByLabel("Start page").selectOption("customer-orders");
  await button(picker, "Done").click();
  const chosen = ["Parts", "Collections", "Manufacture"];
  await expect(pins(page)).toHaveText(chosen);
  const other = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    const login = await other.request.post("/api/accounts", {
      headers: { origin: baseURL },
      data: {
        action: "login",
        email: "owner@example.test",
        password: "disposable-test-password",
      },
    });
    expect(login.ok()).toBeTruthy();
    const remote = await other.newPage();
    await remote.goto("/");
    await expect(remote).toHaveURL(/\/inventory\.html#customer-orders$/);
    const editor = await edit(remote);
    await expect(pins(editor)).toHaveText(chosen);
    await pins(editor)
      .filter({ hasText: /^Parts$/ })
      .click();
    await expect(remote.locator(".items-heading")).toBeVisible();
    await edit(remote);
    await expect(editor.getByLabel("Start page")).toHaveValue(
      "customer-orders",
    );
    for (const name of chosen) await button(editor, "Remove " + name).click();
    await expect(
      editor.getByText("Choose a pin below to add your first shortcut."),
    ).toBeVisible();
    await button(editor, "Done").click();
    await remote.reload();
    await expect(button(remote, "User")).toBeEnabled();
    await edit(remote);
    await expect(pins(editor)).toHaveCount(0);
    await button(editor, "Reset pins").click();
    await expect(pins(editor)).toHaveText(defaults);
    await button(editor, "Done").click();
    await remote.locator(".ui-site-brand").click();
    await expect(remote).toHaveURL(/\/inventory\.html#customer-orders$/);
  } finally {
    await other.close();
  }
});

test("pausing a feature hides its pins and preserves the home until restored", async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  const update = async (showInventory) => {
    const url = "/api/project-engine/settings";
    const settings = await (await context.request.get(url)).json();
    const saved = await context.request.patch(url, {
      headers: { origin: baseURL },
      data: {
        expectedRevision: settings.revision,
        value: { ...settings, showInventory },
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  };
  const picker = await edit(page);
  await button(picker, "Pin Invoices").click();
  await picker.getByLabel("Start page").selectOption("invoices");
  await button(picker, "Done").click();
  await expect(pins(page)).toHaveText([...defaults, "Invoices"]);
  await update(false);
  await page.goto("/");
  await expect(page).toHaveURL(/\/items\.html$/);
  await expect(pins(page)).toHaveText(defaults);
  await edit(page);
  await expect(picker.getByLabel("Start page")).toHaveValue("invoices");
  await expect(button(picker, "Pin Invoices")).toHaveCount(0);
  await button(picker, "Pin Knowledge").click();
  await button(picker, "Done").click();
  await update(true);
  await page.goto("/");
  await expect(page).toHaveURL(/\/inventory\.html#invoices$/);
  await expect(pins(page)).toHaveText([...defaults, "Invoices", "Knowledge"]);
});
