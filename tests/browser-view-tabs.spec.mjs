import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context, request, baseURL, page }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  await page.setViewportSize({ width: 360, height: 740 });
});

test("Invoice searches stay with their stage", async ({ page }) => {
  await page.goto("/inventory.html#invoices");
  const invoices = page.getByRole("region", { name: "Invoices", exact: true });
  const search = invoices.getByRole("searchbox");
  const stage = (name) => page.getByRole("button", { name });
  await search.fill("Fixture");
  await stage(/^Draft /).click();
  await expect(page).toHaveURL(/stage=draft#invoices/);
  await expect(search).toHaveValue("");
  await search.fill("Bracket");
  await stage(/^All /).click();
  await expect(search).toHaveValue("Fixture");
  await stage(/^Draft /).click();
  await expect(search).toHaveValue("Bracket");
  await expect(invoices).toContainText("No matching records.");
  await search.clear();
  await stage(/^All /).click();
  await stage(/^Draft /).click();
  await expect(search).toHaveValue("");
  await expect(invoices).toContainText("No draft invoices.");
});

test("Department searches follow the selected view and browser history", async ({
  page,
}) => {
  await page.goto("/departments.html?department=accounting#invoices");
  const views = page.getByRole("navigation", { name: "Accounting views" });
  const filter = page.getByRole("searchbox", { name: "Filter records" });
  await filter.fill("Fixture");
  await views.getByRole("link", { name: /^Payments/ }).click();
  await expect(filter).toHaveValue("");
  await filter.fill("Bracket");
  await page.goBack();
  await expect(filter).toHaveValue("Fixture");
  await page.goForward();
  await expect(filter).toHaveValue("Bracket");
  await expect(views.getByRole("link", { name: /^Payments/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(filter).toHaveValue("Bracket");
});
