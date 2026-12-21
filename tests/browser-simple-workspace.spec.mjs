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
    .getByRole("navigation", { name: "Main navigation" })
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
  await expect(nav).toHaveText(["Parts", "Projects", "Knowledge"]);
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
  await expect(nav).toHaveText(["Parts", "Projects", "My Work", "Knowledge"]);
  await expect(page.locator("#person")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Engineering", exact: true }),
  ).toBeVisible();
  await use({ showProduction: true, showTeam: false });
  await page.goto("/tasks.html?view=responsibilities&person=unassigned");
  await expect(nav).toHaveText([
    "Parts",
    "Projects",
    "Manufacturing",
    "My Work",
    "Knowledge",
  ]);
  await expect(page.locator("#person, #department")).toHaveCount(0);
  await expect(page.locator("#task-filter")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Responsibilities" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});
