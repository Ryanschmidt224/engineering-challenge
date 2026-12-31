import { test, expect } from "@playwright/test";

const navigation = "/api/project-engine/directory-layout?directory=navigation";
const vendor = "Quote requests to vendors";
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const pins = (page) =>
  page.getByRole("navigation", { name: "Pinned pages" }).getByRole("link");
const write = (request) =>
  request.url().endsWith(navigation) && request.method() === "PUT";

test.beforeEach(async ({ context, request, baseURL, page }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  // Start from an explicit list so department defaults cannot mask a lost pin.
  const seed = await context.request.put(navigation, {
    headers: { origin: baseURL },
    data: {
      expectedRevision: null,
      layout: { pins: ["knowledge"], home: null },
    },
  });
  expect(seed.ok(), await seed.text()).toBeTruthy();
  await page.goto("/inventory.html#quotes");
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await expect(page.getByRole("tab", { name: vendor })).toBeVisible();
  await expect(pins(page)).toHaveText(["Knowledge"]);
});

test("quick pin clicks retain their order and destinations across a route change", async ({
  page,
}) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const writes = [];
  await page.route("**" + navigation, async (route) => {
    const request = route.request();
    if (write(request)) {
      writes.push(request.postDataJSON().layout.pins);
      if (writes.length === 1) await gate;
    }
    await route.continue();
  });
  try {
    await button(page, "Pin Quotes").click();
    await expect.poll(() => writes.length).toBe(1);
    await button(page, "Pin " + vendor).click();
    await page
      .getByRole("navigation", { name: "Orders", exact: true })
      .getByRole("link", { name: "Customer orders", exact: true })
      .click();
    await expect(page).toHaveURL("/inventory.html#customer-orders");
  } finally {
    release();
  }
  const expected = ["Knowledge", "Quotes", vendor];
  await expect(pins(page)).toHaveText(expected);
  await expect
    .poll(() => writes)
    .toEqual([
      ["knowledge", "quotes"],
      ["knowledge", "quotes", "vendor-quotes"],
    ]);
  await page.reload();
  await expect(pins(page)).toHaveText(expected);
});

test("a conflicting pin refreshes the other tab's preferences before a deliberate retry", async ({
  context,
  page,
}) => {
  const other = await context.newPage();
  await other.goto("/items.html");
  await other.locator(".ui-site-account").click();
  await other.getByRole("menuitem", { name: "Edit pins" }).click();
  const picker = other.getByRole("dialog", { name: "Edit pins" });
  await button(picker, "Pin Collections").click();
  await expect(button(picker, "Unpin Collections")).toBeVisible();
  await picker.getByLabel("Start page").selectOption("customer-orders");
  await button(picker, "Done").click();
  await other.close();

  // A page reload would also pick up the latest pins but lose the active search.
  const search = page.getByRole("searchbox", { name: "Search quotes" });
  await search.fill("Fixture plate");
  const conflict = page.waitForResponse((response) =>
    write(response.request()),
  );
  await button(page, "Pin Quotes").click();
  expect((await conflict).status()).toBe(409);
  await expect(pins(page)).toHaveText(["Knowledge", "Collections"]);
  await expect(search).toHaveValue("Fixture plate");
  await button(page, "Pin Quotes").click();
  await expect(pins(page)).toHaveText(["Knowledge", "Collections", "Quotes"]);
  await expect(search).toHaveValue("Fixture plate");
  const saved = await (await context.request.get(navigation)).json();
  expect(saved.layout).toEqual({
    pins: ["knowledge", "collections", "quotes"],
    home: "customer-orders",
  });
});

test("a delayed pin save cannot replace the next session's shortcuts", async ({
  page,
}) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let pending = false,
    writes = 0;
  await page.route("**" + navigation, async (route) => {
    if (write(route.request())) {
      writes++;
      const result = await route.fetch();
      pending = true;
      await gate;
      return route.fulfill({ response: result });
    }
    return route.fulfill({
      json: {
        account: "next-session",
        user: { id: "next-session", role: "admin" },
        revision: "initial",
        layout: { home: null, pins: ["items"] },
      },
    });
  });
  try {
    await button(page, "Pin Quotes").click();
    await expect.poll(() => pending).toBe(true);
    await button(page, "Pin " + vendor).click();
    // Some editors stay mounted when a different person signs in.
    await page.evaluate(() =>
      window.dispatchEvent(new Event("bs:owner-session-changed")),
    );
    await expect(pins(page)).toHaveText(["Parts"]);
  } finally {
    release();
  }
  await expect(button(page, "Pin Quotes")).toBeHidden();
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Show pin controls" }).click();
  await expect(button(page, "Pin " + vendor)).toBeEnabled();
  await expect(button(page, "Pin Quotes")).toBeEnabled();
  await expect(pins(page)).toHaveText(["Parts"]);
  expect(writes).toBe(1);
});
