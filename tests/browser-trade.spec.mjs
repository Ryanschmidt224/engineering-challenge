import { test, expect } from "@playwright/test";

const button = (ctx, name) => ctx.getByRole("button", { name, exact: true });
const field = (ctx, name) => ctx.getByLabel(name, { exact: true });
const endpoint = "/api/inventory";
const url = "/inventory.html#customer-orders";
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function fixture({ page, context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  page.on("pageerror", (e) => {
    throw e;
  });
  const read = async (suffix = "") =>
    (await context.request.get(endpoint + suffix)).json();
  const save = async (data) => {
    const result = await context.request.post(endpoint, {
      headers: { origin: baseURL },
      data: {
        expectedRevision: (await read()).revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  return { read, save };
}

test("Orders separates customer demand from purchases, held deliveries and replacements", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { read, save } = await fixture({ page, context, request, baseURL });
  const team = await (
    await context.request.post("/api/team", {
      headers: { origin: baseURL },
      data: {
        action: "add",
        kind: "vendors",
        name: "North Shop",
        expectedRevision: (
          await (await context.request.get("/api/team")).json()
        ).revision,
        operationId: crypto.randomUUID(),
      },
    })
  ).json();
  const { itemId } = await save({
    action: "saveItem",
    item: { sku: "P101", name: "Square", unit: "pcs", initialQuantity: 0 },
  });
  await save({
    action: "recordCustomerOrder",
    source: "customer",
    name: "Mesa Motion",
    reference: "MM-7441",
    quantity: 12,
    stockId: itemId,
    dueDate: "2090-01-11",
    unitCents: 10500,
  });
  const { orderId } = await save({
    action: "saveOrder",
    order: {
      vendorId: team.addedId,
      buyerId: team.ownerPersonId,
      expectedDate: "2090-01-07",
      lines: [{ stockId: itemId, unitCents: 5100, quantity: 12 }],
    },
  });
  const placed = await save({ action: "place", orderId });
  await page.goto(url);
  const customers = page.getByRole("region", {
    name: "Customer orders",
    exact: true,
  });
  const suppliers = page.getByRole("region", {
    name: "Vendor purchase orders",
  });
  const customerTab = page.getByRole("tab", {
    name: "Customer orders",
    exact: true,
  });
  const supplierTab = page.getByRole("tab", {
    name: "Vendor purchase orders",
    exact: true,
  });
  await expect(customerTab).toHaveAttribute("aria-selected", "true");
  await expect(suppliers).toBeHidden();
  await expect(customers.locator("summary")).toContainText("SO-1");
  await expect(customers.locator("summary")).toContainText("MM-7441");
  await expect(customers.locator("summary")).toContainText("$1,260.00");
  await field(customers, "Search orders").fill("MM-7441");
  await supplierTab.click();
  await expect(page).toHaveURL(
    "/inventory.html?queue=vendor-orders#customer-orders",
  );
  await expect(supplierTab).toHaveAttribute("aria-selected", "true");
  await expect(customers).toBeHidden();
  await expect(suppliers).toContainText("$612.00");
  await page.screenshot({ path: info.outputPath("orders.png") });
  await field(suppliers, "Search POs").fill("nothing");
  await expect(suppliers).toContainText("No matching purchases");
  await customerTab.click();
  await expect(field(customers, "Search orders")).toHaveValue("MM-7441");
  await expect(customers.locator("summary")).toBeVisible();
  await supplierTab.click();
  await expect(field(suppliers, "Search POs")).toHaveValue("nothing");
  await field(suppliers, "Search POs").fill("P101");
  await suppliers.getByRole("link", { name: placed.orders[0].number }).click();
  const demand = page.getByRole("link", { name: /SO-1 · Mesa Motion/ });
  await expect(demand).toBeVisible();
  await button(page, "Receive items").click();
  await button(page, "Fill remaining").click();
  await field(page, "Inspect before accepting").check();
  await button(page, "Record receipt").click();
  await expect(button(page, "Inspect delivery")).toBeVisible();
  expect((await read()).items[0].onHand).toBe(0);
  await button(page, "Inspect delivery").click();
  await field(page, "Accept").fill("10");
  await field(page, "Reject").fill("2");
  await button(page, "Record inspection").click();
  await expect(
    page.getByText("Enter a reason for the rejected pieces."),
  ).toBeVisible();
  await field(page, "Inspection notes").fill(
    "Two undersize. Request replacements.",
  );
  await button(page, "Record inspection").click();
  await expect(button(page, "Receive items")).toBeVisible();
  expect((await read()).items[0].onHand).toBe(10);
  await button(page, "Receive items").click();
  await button(page, "Fill remaining").click();
  await expect(field(page, "Receive now")).toHaveValue("2");
  await button(page, "Record receipt").click();
  await expect(page.locator(".purchase-status")).toHaveText("Received");
  expect((await read()).items[0].onHand).toBe(12);
  await demand.click();
  await expect(customers.locator(".customer-entry[open]")).toBeVisible();
  await field(customers, "Order view").selectOption({
    label: "Ready to ship (1)",
  });
  await expect(customers.locator("summary")).toContainText("Reserved");
  await supplierTab.click();
  await field(suppliers, "Purchase view").selectOption({ label: "All orders" });
  await expect(suppliers).toContainText("Received");
  await page.setViewportSize({ width: 390, height: 840 });
  await fits(page);
});
