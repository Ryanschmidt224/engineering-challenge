import { test, expect } from "@playwright/test";

test("the guided drill guide order uses isolated stock and preserves the owner's ledger", async ({
  page,
  baseURL,
  context,
  request,
}) => {
  const path = "/api/inventory";
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get(path)).json();
  const before = await read();
  const writes = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === path && r.method() !== "GET")
      writes.push(r.method());
  });
  await page.goto("/inventory.html#customer-orders");
  await page.getByRole("link", { name: "Example order" }).click();
  const root = page.locator(".guide-example");
  await expect(root).toContainText("42% margin");
  await expect(root).toContainText("$217.50");
  await page.getByRole("button", { name: /8 · Close sale/ }).click();
  await expect(root).toContainText("INV-1001 · 3 pcs · $375.00 · Paid");
  await expect(root).toContainText("DG-A-3");
  await page.setViewportSize({ width: 360, height: 900 });
  await page.getByLabel("Example scenario").selectOption("reject");
  await page.getByRole("button", { name: /13 · Close sale/ }).click();
  await expect(root).toContainText("INV-1002 · 1 pcs · $125.00 · Paid");
  await expect(root).toContainText("DG-B-1");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByLabel("Example scenario").selectOption("split");
  await page.getByRole("button", { name: /9 · Close sale/ }).click();
  await expect(root).toContainText("INV-1002 · 2 pcs · $250.00 · Paid");
  await root.getByRole("link", { name: "Customer orders" }).click();
  await expect(page.getByRole("link", { name: "Example order" })).toBeVisible();
  expect(writes).toEqual([]);
  expect((await read()).revision).toBe(before.revision);
});
