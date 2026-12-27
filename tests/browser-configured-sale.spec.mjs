import { test, expect } from "@playwright/test";
import { setupConfiguration } from "./helpers/configuration.mjs";

test("Configured builds carry exact selections through partial approval and order review", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { post, read, rule, items } = await setupConfiguration({
    page,
    context,
    request,
    baseURL,
  });
  const saved = await post({
    action: "saveConfiguration",
    configuration: rule,
  });
  await page.goto(
    "/inventory.html?configure=" + saved.configurationId + "#quotes",
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const choice = (name) => page.getByRole("radio", { name });
  const summary = page.locator(".build-summary");
  await expect(summary).toContainText("2 workdays");
  await field("Customer").fill("Assembly buyer");
  await field("Systems").fill("3");
  await expect(summary).toContainText("11 workdays");
  await expect(summary).toContainText("$36,000.00");
  await choice("Priority 1").check();
  await expect(summary).toContainText("9 workdays");
  await choice(/^Standard$/).check();
  await field("Systems").fill("1");
  await choice(/Large machine/).check();
  await expect(choice(/Industrial computer/)).toBeChecked();
  await expect(summary).toContainText("$16,800.00");
  await expect(summary).toContainText("9 workdays");
  await page.screenshot({
    path: info.outputPath("configure.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 800 });
  const fits = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  await fits();
  await page.screenshot({ path: info.outputPath("phone.png"), fullPage: true });
  await page.getByText("Save this build", { exact: true }).click();
  await field("Build name").fill("Wide option");
  await btn("Save build").click();
  await expect(page.locator(".build-card")).toContainText("Saved Wide option");
  await expect(field("Customer")).toHaveValue("Assembly buyer");
  await field("Unit selling price ($)").fill("16500");
  await btn("Add to quote").click();
  await btn("Configure a build").click();
  const second = page.locator(".build-card").nth(1);
  await expect(second).toContainText("2 workdays");
  await second
    .getByLabel("Saved builds")
    .selectOption({ label: "Wide option" });
  await expect(second).toContainText("$16,800.00");
  await second.getByRole("radio", { name: /Standard machine/ }).check();
  await second.getByRole("radio", { name: /Standard computer/ }).check();
  await expect(second.locator(".build-summary")).toContainText("$12,000.00");
  await btn("Customer preview").click();
  const paper = page.locator(".sale-paper");
  await expect(paper).toContainText("C0342");
  await expect(paper).toContainText("Large machine");
  await expect(paper).toContainText("Standard computer");
  await expect(paper).toContainText("$28,500.00");
  await expect(paper).not.toContainText(
    /Bottleneck|available|margin|unit cost/i,
  );
  await fits();
  await btn("Mark as sent").click();
  await field("Line 2 decision").selectOption("accepted");
  await field("Customer PO or reference").fill("PO-Select");
  await btn("Record response").click();
  await expect(btn("Confirm order")).toBeVisible();
  await btn("Confirm order").click();
  await expect(page).toHaveURL(/customerOrder=.*#customer-orders/);
  const final = await read();
  expect(final.customerOrders).toHaveLength(1);
  expect(final.customerOrders[0].configuration.selection).toEqual([
    items[0].id,
    items[2].id,
  ]);
  expect(final.quotes[0].lines[0]).toMatchObject({
    approval: "pending",
    unitCents: 1650000,
  });
  expect(final.items.find((item) => item.id === items[1].id).reserved).toBe(0);
  expect(final.items.find((item) => item.id === items[0].id).reserved).toBe(1);
  await fits();
});

test("Unavailable stock and a revised setup preserve negotiated draft choices", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { post, read, rule, items } = await setupConfiguration({
    page,
    context,
    request,
    baseURL,
  });
  const { configurationId: id, configurationRevision: revision } = await post({
    action: "saveConfiguration",
    configuration: rule,
  });
  await page.goto("/inventory.html?configure=" + id + "#quotes");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const price = page.getByLabel("Unit selling price ($)", { exact: true });
  const customer = page.getByLabel("Customer", { exact: true });
  const leave = async () => {
    await page.getByRole("link", { name: "All quotes", exact: true }).click();
    await button("Save draft and leave").click();
    await expect(page.locator(".sale-row")).toContainText("Incomplete draft");
  };
  await customer.fill("Assembly buyer");
  await page.getByRole("radio", { name: /Large machine/ }).check();
  await expect(page.locator(".build-summary")).toContainText("9 workdays");
  await price.fill("16655");
  await button("Save draft").click();
  await expect(page).toHaveURL(/quote=.*#quotes/);
  await expect(page.locator(".build-summary")).toContainText("9 workdays");
  const selection = [items[1].id, items[3].id];
  const expected = {
    configuration: { id, revision, selection },
    fixedCents: 1665500,
  };
  expect((await read()).quotes[0].lines[0]).toMatchObject(expected);
  const check = "**/api/inventory?view=quote*";
  await page.route(check, (route) =>
    route.fulfill({ status: 503, json: { error: "Stock check offline" } }),
  );
  await page.reload();
  await expect(button("Retry stock check")).toBeVisible();
  await expect(price).toHaveValue("16655.00");
  await customer.fill("New buyer");
  await leave();
  expect((await read()).quotes[0].worksheet[0]).toMatchObject(expected);
  await page.locator(".sale-row").click();
  await expect(button("Retry stock check")).toBeVisible();
  await price.fill("16221");
  await page.unroute(check);
  await button("Retry stock check").click();
  await expect(page.locator(".build-summary")).toContainText("9 workdays");
  await expect(price).toHaveValue("16221");
  await button("Save draft").click();
  await expect(
    page.getByText("Finish the incomplete lines", { exact: false }),
  ).toHaveCount(0);
  await expect(page.locator(".build-summary")).toContainText("9 workdays");
  await post({
    action: "saveConfiguration",
    configuration: { ...rule, id, revision, baseCents: rule.baseCents + 1000 },
  });
  await page.reload();
  await expect(button("Review current setup")).toBeVisible();
  await customer.fill("Updated buyer");
  await leave();
  expect((await read()).quotes[0].worksheet[0]).toMatchObject({
    ...expected,
    fixedCents: 1622100,
  });
  await page.locator(".sale-row").click();
  await expect(button("Review current setup")).toBeVisible();
  await expect(button("Customer preview")).toBeDisabled();
});
