import { expect, test } from "@playwright/test";

const defaults = ["My Work", "Parts", "Work orders"];
const pins = (page) =>
  page.getByRole("navigation", { name: "Pinned pages" }).getByRole("link");
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const edit = async (page) => {
  await button(page, "Edit pins").click();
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

test("the page heading pins and unpins Quotes across page visits", async ({
  page,
}) => {
  await page.goto("/inventory.html#quotes");
  await button(page, "Pin Quotes").click();
  await expect(button(page, "Unpin Quotes")).toBeEnabled();
  await expect(pins(page)).toHaveText([...defaults, "Quotes"]);
  await page.goto("/items.html");
  await pins(page)
    .filter({ hasText: /^Quotes$/ })
    .click();
  await expect(page).toHaveURL(/\/inventory\.html#quotes$/);
  await button(page, "Unpin Quotes").click();
  await expect(pins(page)).toHaveText(defaults);
  await page.reload();
  await expect(button(page, "Pin Quotes")).toBeEnabled();
  await expect(pins(page)).toHaveText(defaults);
});

test("pin order and start page follow the signed-in account to another browser", async ({
  page,
  browser,
  baseURL,
}) => {
  test.slow();
  await button(page, "Resources").click();
  const resources = page.getByRole("dialog", { name: "Resources" });
  await button(resources, "Pin Collections").click();
  await expect(button(resources, "Unpin Collections")).toBeVisible();
  await button(resources, "Edit pins").click();
  const picker = page.getByRole("dialog", { name: "Edit pins" });
  await button(picker, "Move Collections up").click();
  await button(picker, "Unpin My Work").click();
  await picker.getByLabel("Start page").selectOption("customer-orders");
  await button(picker, "Done").click();
  const chosen = ["Parts", "Collections", "Work orders"];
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
    await expect(button(remote, "Edit pins")).toBeEnabled();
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
