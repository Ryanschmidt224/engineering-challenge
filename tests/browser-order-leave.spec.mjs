import { expect, test } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const vendor = "Vendor purchase orders";
const endpoint = "/api/inventory";

async function fixture({ context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async () => (await context.request.get(endpoint)).json();
  const write = async (command) => {
    const { revision } = await read();
    const result = await context.request.post(endpoint, {
      headers: { origin: baseURL },
      data: {
        ...command,
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "F-22",
      name: "Fixture plate",
      unit: "pcs",
      initialQuantity: 4,
    },
  });
  return { read, write, itemId };
}

test("An order under the vendor tab stays protected until the user discards it", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read } = await fixture({ context, request, baseURL });
  await page.goto("/inventory.html#customer-orders");
  const customer = field(page, "Customer");
  await customer.fill("Sample Tooling");
  await tab(page, vendor).click();
  await button(page, "New purchase order").click();
  await button(page, "Keep editing").click();
  await expect(page).toHaveURL(
    "/inventory.html?queue=vendor-orders#customer-orders",
  );
  await page
    .getByRole("link", { name: "Internal orders", exact: true })
    .click();
  await button(page, "Keep editing").click();
  await tab(page, "Customer orders").click();
  await expect(customer).toHaveValue("Sample Tooling");
  await button(page, "Cancel").click();
  await button(page, "Keep editing").click();
  await expect(customer).toHaveValue("Sample Tooling");
  await button(page, "Cancel").click();
  await button(page, "Discard changes").click();
  await expect(customer).toHaveCount(0);
  await expect(button(page, "New order")).toBeFocused();
  const state = await read();
  expect(state.customerOrders).toEqual([]);
  expect(state.orders).toEqual([]);
});

test("Back to a specific order preserves the entered partial shipment and the open order form", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, write, itemId } = await fixture({ context, request, baseURL });
  const { customerOrderId } = await write({
    action: "recordCustomerOrder",
    source: "customer",
    name: "Sample Tooling",
    stockId: itemId,
    reference: "S-12",
    quantity: 2,
  });
  const url =
    "/inventory.html?customerOrder=" +
    customerOrderId +
    "&orderTab=shipping#customer-orders";
  await page.goto(url);
  const ship = field(page, "Ship qty");
  await expect(ship).toHaveValue("2");
  await ship.fill("1");
  await button(page, "New order").click();
  await field(page, "Customer").fill("Second customer");
  await tab(page, vendor).click();
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(ship).toHaveValue("1");
  await expect(field(page, "Customer")).toHaveValue("Second customer");
  expect((await read()).items[0].onHand).toBe(4);
});

test("An unsuccessful internal order stays editable and guarded until a confirmed retry", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read } = await fixture({ context, request, baseURL });
  await page.goto("/inventory.html#internal-orders");
  const requester = field(page, "Requested by");
  await requester.fill("Assembly");
  await field(page, "Reference").fill("REQ-5");
  await page.route(
    "**/api/inventory",
    (route) =>
      route.fulfill({ status: 409, json: { error: "Order changed." } }),
    { times: 1 },
  );
  await button(page, "Record order").click();
  await expect(page.locator("#inventory-error")).toContainText(
    "Order changed.",
  );
  await expect(requester).toBeEditable();
  await page.locator("#inventory-refresh").click();
  await button(page, "Keep editing").click();
  await expect(requester).toHaveValue("Assembly");
  await button(page, "Record order").click();
  await expect(page.locator(".customer-entry summary")).toContainText("REQ-5");
  await page
    .getByRole("link", { name: "Customer orders", exact: true })
    .click();
  await expect(page).toHaveURL("/inventory.html#customer-orders");
  expect((await read()).customerOrders).toHaveLength(1);
});
