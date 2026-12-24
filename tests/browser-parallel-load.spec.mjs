import { test, expect } from "@playwright/test";

const settings = "/api/project-engine/settings";
const inventory = "/api/inventory";
const mainLink = (page, name) =>
  page
    .getByRole("navigation", { name: "Main navigation" })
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
  await expect(mainLink(page, "Work Orders")).toBeVisible();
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
    "Work Orders",
    settings,
    inventory,
    () => expect(page.locator(".shop-page")).toHaveCount(0),
  );
  await expect(page.locator(".shop-page")).toBeVisible();
  expect(received).toHaveLength(1);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => received).toEqual([inventory, inventory]);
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
    "Work Orders",
    settings,
    inventory,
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
  await expect(mainLink(page, "Work Orders")).toBeHidden();
});

test("Orders reuses its opening inventory read when the settings arrive", async ({
  page,
}) => {
  const received = await openWhilePending(
    page,
    "/project.html",
    "Orders",
    settings,
    inventory,
    () => expect(page.locator("#stock")).toBeHidden(),
  );
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeVisible();
  expect(received).toHaveLength(1);
});
