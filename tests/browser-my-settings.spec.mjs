import { expect, test } from "@playwright/test";

const settings = "/items.html?view=my-settings";
const button = (root, name) => root.getByRole("button", { name });
test.beforeEach(async ({ context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  for (const [name, part_number] of [
    ["Drive hub", "DH101"],
    ["Plate", "PL100"],
  ]) {
    const r = await api.post("/api/project-engine/library", {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        assignNumber: false,
        details: { name, part_number },
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const endpoint = "/api/project-engine/part-organization";
  const r = await api.put(endpoint, {
    headers: { origin },
    data: {
      ...(await (await api.get(endpoint)).json()),
      collections: ["Machining", "Assembly"].map((name, i) => ({
        name,
        id: "group-" + i,
        description: "",
        partIds: [],
      })),
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
});

test("Personal shortcuts are searchable, ordered, saved across visits and removable on a phone", async ({
  page,
}, info) => {
  await page.goto("/items.html");
  await page
    .locator("#parts-rail")
    .getByRole("link", { name: "My settings" })
    .click();
  const area = page.locator(".my-settings");
  const search = area.getByRole("searchbox");
  const check = (name) => area.getByRole("checkbox", { name });
  await search.fill("DH10");
  await expect(check(/Plate/)).toHaveCount(0);
  await check(/Drive hub/).check();
  await search.fill("");
  await check(/Plate/).check();
  await button(area, /Move .*Plate up/).click();
  const rows = area.locator(".personal-order");
  await expect(rows.first()).toContainText("Plate");
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings.png") });
  await button(area, "My collections").click();
  await check("Machining").check();
  await check("Assembly").check();
  await button(area, "Move Assembly up").click();
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await button(area, "Done").click();
  await expect(page.locator("#parts-my-collections button span")).toHaveText([
    "Assembly",
    "Machining",
  ]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(settings);
  await expect(rows.first()).toContainText("Plate");
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button(area, /Remove .*Plate from My parts/).click();
  await expect(check(/Plate/)).not.toBeChecked();
  await expect(area.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Drive hub");
});

test("A stale settings tab protects a newer selection until the user reloads", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await Promise.all([page.goto(settings), second.goto(settings)]);
  const check = (root, name) => root.getByRole("checkbox", { name });
  await expect(check(second, /Plate/)).toBeVisible();
  await check(page, /Drive hub/).check();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await check(second, /Plate/).check();
  await expect(second.getByText(/Unsaved changes/)).toBeVisible();
  await expect(button(second, "Done")).toBeDisabled();
  await button(second, "Reload lists").click();
  await expect(check(second, /Drive hub/)).toBeChecked();
  await expect(check(second, /Plate/)).not.toBeChecked();
});
