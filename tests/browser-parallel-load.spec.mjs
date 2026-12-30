import { test, expect } from "@playwright/test";

const settings = "/api/project-engine/settings";
const inventory = "/api/inventory";
const workflow = inventory + "?view=workflow";
const mainLink = (page, name) =>
  page
    .getByRole("navigation", {
      name: ["Parts", "Work orders"].includes(name)
        ? "Pinned pages"
        : "Main navigation",
    })
    .getByRole("link", { name, exact: true });

test.beforeEach(async ({ context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
});

// Hold one response so these assertions check actual overlap, not wall time.
async function openWhilePending(page, from, name, path, expected, inspect) {
  await page.goto(from);
  await expect(mainLink(page, "Work orders")).toBeVisible();
  const received = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === inventory) received.push(url.pathname + url.search);
  });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route("**" + path, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await mainLink(page, name).click();
    await expect.poll(() => received).toEqual([expected]);
    await expect(mainLink(page, name)).toHaveAttribute("aria-current", "page");
    await inspect();
  } finally {
    release();
  }
  return received;
}

test("Parts requests only the directory summary while its library is pending", async ({
  page,
}) => {
  const received = await openWhilePending(
    page,
    "/project.html",
    "Parts",
    "/api/project-engine/library",
    inventory + "?view=stock&directory=1",
    () => expect(page.locator("#items-search")).toBeDisabled(),
  );
  await expect(page.locator("#items-search")).toBeEnabled();
  await expect(page.locator("#items-count")).toContainText("items");
  expect(received).toHaveLength(1);
});

test("Work Orders reads the queue alongside settings and refreshes on demand", async ({
  page,
}) => {
  const received = await openWhilePending(
    page,
    "/tasks.html",
    "Work orders",
    settings,
    workflow,
    () => expect(page.locator(".shop-page")).toHaveCount(0),
  );
  await expect(page.locator(".shop-page")).toBeVisible();
  expect(received).toHaveLength(1);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => received).toEqual([workflow, workflow]);
});

test("Bookmarked Work Orders and reload start the layout and queue before settings finish", async ({
  page,
}) => {
  const layout = "/api/project-engine/directory-layout?directory=work-orders";
  const reads = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    const path = url.pathname + url.search;
    if (url.pathname === inventory || path === layout) reads.push(path);
  });
  for (const open of [
    () => page.goto("/inventory.html#manufacturing"),
    () => page.reload(),
  ]) {
    reads.length = 0;
    const gate = Promise.withResolvers();
    await page.route(
      "**" + settings,
      async (route) => {
        await gate.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await open();
      await expect.poll(() => [...reads].sort()).toEqual([workflow, layout]);
      await expect(page.locator(".shop-page")).toHaveCount(0);
    } finally {
      gate.resolve();
    }
    await expect(page.locator(".shop-page")).toBeVisible();
    expect(reads).toHaveLength(2);
  }
});

test("A settings sign-in failure keeps a prefetched work queue hidden", async ({
  page,
}) => {
  await page.route("**" + settings, (route) =>
    route.fulfill({ status: 401, json: { error: "Session expired." } }),
  );
  const queue = page.waitForResponse("**" + workflow);
  await page.goto("/inventory.html#manufacturing");
  expect((await queue).ok()).toBe(true);
  await expect(page.locator("#inventory-error")).toContainText(
    "Session expired.",
  );
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.locator(".shop-page")).toHaveCount(0);
  await page.unroute("**" + settings);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator(".shop-page")).toBeVisible();
});

test("Switching from Work Orders to Stock retrieves actual movement history", async ({
  page,
  context,
  baseURL,
}) => {
  const saved = await context.request.post(inventory, {
    headers: { origin: baseURL },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: "empty-v1",
      action: "saveItem",
      item: { name: "Brass bar", unit: "ft", initialQuantity: 7 },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const { itemId } = await saved.json();
  const queue = page.waitForResponse("**" + workflow);
  await page.goto("/inventory.html?stock=" + itemId + "#manufacturing");
  await expect(page.locator(".shop-page")).toBeVisible();
  expect((await (await queue).json()).movements).toEqual([]);
  await page.evaluate(() => {
    location.hash = "stock";
  });
  await expect(
    page.getByRole("table", { name: "Stock history" }),
  ).toContainText("Opening balance");
});

test("Work Orders discards the early response if production is now off", async ({
  page,
  context,
  baseURL,
}) => {
  const current = await (await context.request.get(settings)).json();
  await openWhilePending(
    page,
    "/website-settings.html",
    "Work orders",
    settings,
    workflow,
    async () => {
      const saved = await context.request.patch(settings, {
        headers: { origin: baseURL },
        data: {
          expectedRevision: current.revision,
          value: { ...current, showProduction: false },
        },
      });
      expect(saved.ok(), await saved.text()).toBe(true);
    },
  );
  await expect(page.locator("#inventory-hidden")).toBeVisible();
  await expect(page.locator(".shop-page")).toHaveCount(0);
  await expect(mainLink(page, "Work orders")).toBeHidden();
});

test("Orders reuses its opening inventory read when the settings arrive", async ({
  page,
}) => {
  const received = await openWhilePending(
    page,
    "/project.html",
    "Quotes & Orders",
    settings,
    inventory,
    () => expect(page.locator("#stock")).toBeHidden(),
  );
  await expect(
    page.getByRole("searchbox", { name: "Search quotes" }),
  ).toBeVisible();
  expect(received).toHaveLength(1);
});

// Match the readable development name as well as the hashed deployment name.
const stockModule = /\/inventory-stock(?:-[A-Z0-9]+)?\.js$/;
const planningModule = /\/supply-planning(?:-[A-Z0-9]+)?\.js$/;

test("Work Orders defers stock controls and a late download cannot replace another tab", async ({
  page,
}) => {
  const modules = [];
  page.on("request", (request) => {
    if (stockModule.test(request.url())) modules.push("stock");
    if (planningModule.test(request.url())) modules.push("planning");
  });
  await page.goto("/inventory.html#manufacturing");
  await expect(page.locator(".shop-page")).toBeVisible();
  expect(modules).toEqual([]);
  const gate = Promise.withResolvers();
  await page.route(stockModule, async (route) => {
    await gate.promise;
    await route.continue();
  });
  const stock = page.waitForResponse(stockModule);
  const search = page.getByRole("searchbox", { name: "Search supply" });
  try {
    await page.evaluate(() => {
      location.hash = "stock";
    });
    await expect(page.locator("#stock")).toContainText("Loading inventory");
    await page.evaluate(() => {
      location.hash = "planning";
    });
    await expect(
      page.getByRole("heading", { name: "Supply planning" }),
    ).toBeVisible();
    await expect(search).toBeEditable();
  } finally {
    gate.resolve();
  }
  expect((await stock).ok()).toBe(true);
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("heading", { name: "Supply planning" }),
  ).toBeVisible();
  await expect(search).toBeEditable();
  await page.goBack();
  await expect(page.getByText("No stock items yet")).toBeVisible();
  expect(modules).toEqual(["stock", "planning"]);
});

test("Direct stock preloads its editor, waits for settings before reading records and recovers on reload", async ({
  page,
}) => {
  const gate = Promise.withResolvers();
  const stock = page.waitForResponse("**" + inventory);
  const reads = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === inventory)
      reads.push(request.url());
  });
  const editor = page.waitForRequest(stockModule);
  await page.route(stockModule, (route) => route.abort());
  await page.route("**" + settings, async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto("/inventory.html#stock");
    await editor;
    expect(reads).toHaveLength(0);
    await expect(page.locator("#stock")).toBeHidden();
  } finally {
    gate.resolve();
  }
  expect((await stock).ok()).toBe(true);
  expect(reads).toHaveLength(1);
  await expect(page.getByRole("alert")).toContainText("could not load");
  await page.unroute(stockModule);
  await page.getByRole("button", { name: "Reload page" }).click();
  await expect(page.getByText("No stock items yet")).toBeVisible();
});
