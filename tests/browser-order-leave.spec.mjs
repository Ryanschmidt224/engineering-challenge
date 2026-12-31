import { expect, test } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const vendor = (page) =>
  page.getByRole("link", { name: "Purchase orders", exact: true });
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

test("A new customer order stays protected until the user discards it", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read } = await fixture({ context, request, baseURL });
  await page.goto("/inventory.html#customer-orders");
  await button(page, "New").click();
  const customer = field(page, "Customer");
  await customer.fill("Sample Tooling");
  await vendor(page).click();
  await button(page, "Keep editing").click();
  await expect(page).toHaveURL("/inventory.html#customer-orders");
  await page
    .getByRole("link", { name: "Internal orders", exact: true })
    .click();
  await button(page, "Keep editing").click();
  await button(page, "Complete").click();
  await button(page, "Keep editing").click();
  await expect(customer).toHaveValue("Sample Tooling");
  await button(page, "Cancel").click();
  await button(page, "Keep editing").click();
  await expect(customer).toHaveValue("Sample Tooling");
  await button(page, "Cancel").click();
  await button(page, "Discard changes").click();
  await expect(customer).toHaveCount(0);
  await expect(button(page, "New")).toBeFocused();
  const state = await read();
  expect(state.customerOrders).toEqual([]);
  expect(state.orders).toEqual([]);
});

test("Switching stages protects the new order and preserves the entered partial shipment", async ({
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
  await button(page, "New").click();
  await field(page, "Customer").fill("Second customer");
  await button(page, "In process").click();
  await button(page, "Keep editing").click();
  await expect(page).toHaveURL(url);
  await expect(field(page, "Customer")).toHaveValue("Second customer");
  await button(page, "In process").click();
  await button(page, "Discard changes").click();
  await expect(ship).toHaveValue("1");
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
  await button(page, "New").click();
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
