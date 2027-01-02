import { test, expect } from "@playwright/test";

test("A fresh workspace rejects stale commands before initial setup and only adds the requested navigation", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const headers = { origin: baseURL };
  const settings = "/api/project-engine/settings";
  const nav = page
    .getByRole("navigation", { name: "Pinned pages" })
    .getByRole("link");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [path, data, message] of [
    ["/api/team", { action: "add", name: "Example" }, "Team management"],
    [
      "/api/inventory",
      {
        action: "saveItem",
        item: { name: "Sample", unit: "pcs", initialQuantity: 2 },
        operationId: crypto.randomUUID(),
        expectedRevision: "empty-v1",
      },
      "Inventory",
    ],
    ["/api/tasks", { action: "claim" }, "My Work"],
  ]) {
    const response = await api.post(path, { headers, data });
    expect(response.status(), await response.text()).toBe(409);
    expect((await response.json()).error).toContain(message);
  }
  await page.goto("/tasks.html");
  await expect(
    page.getByRole("link", { name: "Open Website settings" }),
  ).toHaveAttribute("href", "/website-settings.html#features");
  await expect(nav).toHaveText(["Parts", "Knowledge"]);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).getByRole("link"),
  ).toHaveText(["Parts & Inventory", "Knowledge Base"]);
  const read = async () => (await api.get(settings)).json();
  const use = async (flags) => {
    const current = await read();
    const res = await api.patch(settings, {
      headers,
      data: {
        expectedRevision: current.revision,
        value: { ...current, ...flags },
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
  };
  expect(await read()).toMatchObject({
    showInventory: false,
    showPurchasing: false,
    showProduction: false,
    showTeam: false,
    automaticReplenishment: false,
  });
  await use({ showTeam: true });
  await page.reload();
  await expect(nav).toHaveText(["Parts", "Tasks", "Knowledge"]);
  await expect(page.locator("#person")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Engineering", exact: true }),
  ).toBeVisible();
  await use({ showProduction: true, showTeam: false });
  await page.goto("/tasks.html?view=responsibilities&person=unassigned");
  await expect(nav).toHaveText(["Tasks", "Parts", "Manufacture"]);
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Manufacture & Assemble" }),
  ).toBeVisible();
  await expect(page.locator("#person, #department")).toHaveCount(0);
  await expect(page.locator("#task-filter")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Responsibilities" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Only core tabs are visible while a new page waits for its actual workspace settings", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const core = ["Parts", "Knowledge"];
  const nav = page
    .getByRole("navigation", { name: "Pinned pages" })
    .getByRole("link");
  const settings = "/api/project-engine/settings";
  const initial = await (await context.request.get(settings)).json();
  for (const destination of ["Parts", "Knowledge", "Parts"]) {
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const delayed = async (route) => {
      await pending;
      await route.continue();
    };
    await page.route("**" + settings, delayed);
    const requested = page.waitForRequest(
      (r) => new URL(r.url()).pathname === settings,
    );
    const ready = page.waitForResponse(
      (r) => new URL(r.url()).pathname === settings,
    );
    try {
      if (page.url() === "about:blank")
        await page.goto("/items.html", { waitUntil: "domcontentloaded" });
      else await nav.filter({ hasText: destination }).click();
      await requested;
      await expect(nav.first()).toBeVisible();
      // Check the real in-flight state without waiting for a final render.
      expect(await nav.allTextContents()).toEqual(core);
    } finally {
      release();
    }
    expect((await ready).ok()).toBe(true);
    await page.unroute("**" + settings, delayed);
    await expect(page.locator("html")).toHaveAttribute(
      "data-production",
      "off",
    );
    await expect(nav).toHaveText(core);
  }
  const result = await context.request.patch(settings, {
    headers: { origin: baseURL },
    data: {
      expectedRevision: initial.revision,
      value: {
        ...initial,
        showInventory: true,
        showPurchasing: true,
        showProduction: true,
        showTeam: true,
        automaticReplenishment: true,
      },
    },
  });
  expect(result.ok(), await result.text()).toBe(true);
  await page.reload();
  await expect(nav).toHaveText(["Tasks", "Parts", "Manufacture"]);
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Manufacture & Assemble" }),
  ).toBeVisible();
});
