import { expect, test } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });

async function setup(context, request, baseURL) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const get = async (path) => {
    const result = await context.request.get(path);
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const write = async (path, data) => {
    const result = await context.request.post(path, {
      headers: { origin },
      data: {
        expectedRevision: (await get(path)).revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const {
    addedId: vendorId,
    people,
    ownerPersonId,
  } = await write("/api/team", {
    action: "add",
    kind: "vendors",
    name: "Valley Bearing",
  });
  const buyerId = people.find((row) => row.name === "Wes").id;
  const stock = await write("/api/inventory", {
    action: "saveItem",
    item: {
      name: "Sleeve bearing",
      sku: "BRG-10",
      unit: "pcs",
      initialQuantity: 1,
    },
  });
  const { orderId } = await write("/api/inventory", {
    action: "saveOrder",
    order: {
      vendorId,
      buyerId,
      expectedDate: "2027-01-31",
      reference: "VB-2034",
      notes: "Owner memo",
      lines: [
        { stockId: stock.itemId, quantity: 3, unitCents: 1234 },
        {
          description: "Outside service",
          quantity: 1,
          unit: "lot",
          unitCents: 5000,
        },
      ],
    },
  });
  const blocked = await write("/api/inventory", {
    action: "saveOrder",
    order: {
      vendorId,
      buyerId: ownerPersonId,
      lines: [
        {
          description: "Private part",
          quantity: 1,
          unit: "pcs",
          unitCents: null,
        },
      ],
    },
  });
  return {
    ownerPersonId,
    buyerId,
    orderId,
    blockedId: blocked.orderId,
    write,
    inventory: () => get("/api/inventory"),
  };
}

test("a buyer can place a purchase order and receive partial shipments with Purchasing access", async ({
  page,
  context,
  browser,
  request,
  baseURL,
}, testInfo) => {
  const { buyerId, orderId, blockedId, write, inventory } = await setup(
    context,
    request,
    baseURL,
  );
  await page.goto("/tasks.html");
  const blocked = page.locator('[data-task-id="' + blockedId + '"]');
  await expect(blocked).toContainText("Needs attention");
  await expect(
    blocked.getByRole("link", { name: "Review order" }),
  ).toHaveAttribute("href", "/inventory.html?order=" + blockedId + "#orders");
  await page.getByRole("combobox", { name: "Person" }).fill("Wes");
  await page.getByRole("option", { name: "Wes", exact: true }).click();
  await page.locator("#task-filter").click();
  await page
    .getByLabel("Project", { exact: true })
    .selectOption({ label: "Purchase orders" });
  const ownerRow = page.locator('[data-task-id="' + orderId + '"]');
  await expect(ownerRow).toContainText("VB-2034");
  await expect(ownerRow.getByRole("link", { name: /PO-/ })).toHaveAttribute(
    "href",
    "/inventory.html?order=" + orderId + "#orders",
  );
  await page.getByLabel("Search tasks").fill("brg-10");
  await expect(ownerRow).toBeVisible();

  await write("/api/team", {
    action: "departments",
    id: buyerId,
    departments: ["Purchasing"],
  });
  const { inviteUrl } = await write("/api/team", {
    action: "invite",
    id: buyerId,
    email: "wes@example.test",
  });
  const member = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    const user = await member.newPage();
    await user.goto(inviteUrl);
    await user
      .getByLabel("Password", { exact: true })
      .fill("temporary-wes-order");
    await user.getByLabel("Confirm password").fill("temporary-wes-order");
    await button(user, "Activate account").click();
    const row = user.locator('[data-task-id="' + orderId + '"]');
    await expect(row).toContainText("Valley Bearing");
    await expect(row).toContainText("Expected");
    await expect(row).toContainText("Draft");
    await expect(row).toContainText("VB-2034");
    const scoped = await (await member.request.get("/api/tasks")).json();
    expect(scoped.tasks).toHaveLength(1);
    expect(JSON.stringify(scoped)).not.toMatch(
      /unitCents|Price|Owner memo|Private part|onHand/i,
    );
    const ledger = await (await member.request.get("/api/inventory")).json();
    expect(ledger.orders.find((o) => o.id === orderId).lines[0].unitCents).toBe(
      1234,
    );
    expect(ledger.access.departments).toEqual(["Purchasing"]);
    await row.locator("summary").click();
    await expect(row).toContainText("BRG-10 - Sleeve bearing");
    await expect(row).toContainText("Outside service");
    await expect(row).not.toContainText("$");
    await user.screenshot({ path: testInfo.outputPath("buyer-tasks.png") });
    const dialog = user.getByRole("dialog");
    await button(row, "Mark ordered").click();
    await button(dialog, "Cancel").click();
    await expect(row).toContainText("Draft");
    await button(row, "Mark ordered").click();
    await button(dialog, "Mark ordered").click();
    await button(row, "Receive").click();
    const stock = dialog
      .getByRole("group", { name: /BRG-10/ })
      .getByLabel("Receive now");
    // Buyer-only receiving must enforce the same whole-piece rule as Orders.
    await stock.fill("1.25");
    expect(await stock.evaluate((input) => input.validity.stepMismatch)).toBe(
      true,
    );
    await button(dialog, "Record receipt").click();
    await expect(dialog).toBeVisible();
    expect((await inventory()).items[0].onHand).toBe(1);
    await stock.fill("1");
    await dialog.getByLabel("Receipt note").fill("First shipment");
    await expect(dialog).not.toContainText("$");
    expect(
      await user.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await user.screenshot({ path: testInfo.outputPath("buyer-receipt.png") });
    await button(dialog, "Record receipt").click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText("Partially received");
    expect((await inventory()).items[0].onHand).toBe(2);
    await button(row, "Receive").click();
    await expect(dialog).toContainText("2 pcs remaining");
    await button(dialog, "Fill remaining").click();
    await expect(stock).toHaveValue("2");
    await button(dialog, "Record receipt").click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await button(user, "Completed").click();
    await expect(row).toContainText("Received");
    await expect(row.getByRole("button")).toHaveCount(0);
    const state = await inventory();
    expect(state.items[0].onHand).toBe(4);
    const complete = state.orders.find((order) => order.id === orderId);
    expect(complete.status).toBe("received");
    expect(complete.receipts).toHaveLength(2);
    expect(complete.receipts[0]).toMatchObject({
      by: "Wes",
      note: "First shipment",
    });
    await button(page, "Refresh").click();
    await button(page, "Completed").click();
    await expect(ownerRow).toContainText("Received");
  } finally {
    await member.close();
  }
});

test("receipt retries preserve quantities and prevent duplicate stock after a lost confirmation", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { buyerId, orderId, write, inventory } = await setup(
    context,
    request,
    baseURL,
  );
  await write("/api/inventory", { action: "place", orderId });
  await page.goto("/tasks.html");
  await page.getByRole("combobox", { name: "Person" }).fill("Wes");
  await page.getByRole("option", { name: "Wes", exact: true }).click();
  const row = page.locator('[data-task-id="' + orderId + '"]');
  await button(row, "Receive").click();
  const dialog = page.getByRole("dialog");
  const quantity = dialog
    .getByRole("group", { name: /BRG-10/ })
    .getByLabel("Receive now");
  await quantity.fill("1");
  const attempts = [];
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postDataJSON().operationId);
    // First the request is lost, then the confirmation of the accepted retry.
    if (attempts.length === 1) return route.abort("failed");
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    await route.abort("failed");
  });
  await button(dialog, "Record receipt").click();
  await expect(dialog.getByRole("alert")).toContainText("Update unconfirmed");
  await expect(quantity).toHaveValue("1");
  expect((await inventory()).items[0].onHand).toBe(1);
  await button(dialog, "Record receipt").click();
  await expect(dialog.getByRole("alert")).toContainText("Update unconfirmed");
  await expect(quantity).toHaveValue("1");
  await button(dialog, "Record receipt").click();
  await expect(dialog.getByRole("alert")).toContainText("refresh tasks");
  await button(dialog, "Cancel").click();
  await expect(row).toContainText("Partially received");
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  expect((await inventory()).items[0].onHand).toBe(2);
});
