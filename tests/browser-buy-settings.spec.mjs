import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const field = (root, name) => root.getByLabel(name, { exact: true });

async function fixture({ context, baseURL, request }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const stock = async () => (await api.get("/api/inventory")).json();
  const team = await (await api.get("/api/team")).json();
  const buyerId = team.people.find((p) => p.name === "Wes").id;
  const vendor = await api.post("/api/team", {
    headers: { origin: baseURL },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: team.revision,
      action: "add",
      kind: "vendors",
      name: "Alloy Source",
    },
  });
  expect(vendor.ok(), await vendor.text()).toBe(true);
  const { addedId: vendorId } = await vendor.json();
  return { api, buyerId, vendorId, stock };
}

test("Inventory saves purchase quantities, owners and vendors and pre-fills a manual PO without ordering", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  const { buyerId, vendorId, stock } = await fixture({
    context,
    baseURL,
    request,
  });
  await page.goto("/inventory.html#stock");
  await button(page, "Add item").click();
  const dialog = page.getByRole("dialog");
  await field(dialog, "Name").fill("Guide bushings");
  await field(dialog, "Opening quantity").fill("14");
  await field(dialog, "Minimum stock").fill("4");
  await field(dialog, "Unit price (USD)").fill("1.40");
  const qty = field(dialog, "Purchase quantity");
  const owner = field(dialog, "Purchasing owner");
  const preferred = field(dialog, "Preferred vendor");
  await expect(qty).toHaveValue("0");
  await qty.fill("4.5");
  expect(await qty.evaluate((n) => n.validity.stepMismatch)).toBe(true);
  await qty.fill("5");
  await expect(owner).toHaveJSProperty("required", true);
  await expect(preferred).toHaveJSProperty("required", true);
  await preferred.selectOption(vendorId);
  await owner.selectOption(buyerId);
  await button(dialog, "Add item").click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const details = page.locator(".stock-detail");
  await expect(details).toContainText("Wes");
  await expect(details).toContainText("5 pcs");
  await expect(details).toContainText("Alloy Source");
  expect((await stock()).items[0]).toMatchObject({
    purchaseQty: 5,
    buyerId,
    vendorId,
  });
  await button(page, "Reorder").click();
  await expect(field(dialog, "Buyer")).toHaveValue(buyerId);
  await expect(field(dialog, "Vendor")).toHaveValue(vendorId);
  await expect(field(dialog, "Quantity")).toHaveValue("5");
  await button(dialog, "Cancel").click();
  expect((await stock()).orders).toHaveLength(0);
  await page.goto("/inventory.html#stock");
  await page.getByRole("link", { name: "Guide bushings" }).click();
  await button(page, "Adjust stock").click();
  await field(dialog, "Action").selectOption("Issue");
  await field(dialog, "Quantity").fill("10");
  await field(dialog, "Reason").fill("Bench stock");
  await button(dialog, "Save adjustment").click();
  await expect(dialog).toHaveCount(0);
  const ledger = await stock();
  expect(ledger.items[0]).toMatchObject({ onHand: 4, onOrder: 0 });
  expect(ledger.orders).toHaveLength(1);
  const [draft] = ledger.orders;
  expect(draft).toMatchObject({
    status: "draft",
    buyerId,
    vendorId,
    lines: [{ stockId: ledger.items[0].id, quantity: 5 }],
  });
  await expect(page.locator("#inventory-notice")).toContainText(draft.number);
  await expect(button(page, draft.number)).toBeVisible();
  const settings = page.locator("#inventory-purchasing");
  await page.goto("/website-settings.html#inventory-purchasing");
  await field(settings, "Show purchasing").uncheck();
  await expect(settings.getByRole("status")).toHaveText("Saved");
  await page.goto("/inventory.html#stock");
  await page.getByRole("link", { name: "Guide bushings" }).click();
  await button(page, "Edit item").click();
  await expect(owner).toHaveCount(0);
  await expect(qty).toHaveCount(0);
  await field(dialog, "Location").fill("Bin 7");
  await button(dialog, "Save item").click();
  await expect(details).toContainText("Bin 7");
  expect((await stock()).items[0]).toMatchObject({
    purchaseQty: 5,
    buyerId,
    vendorId,
    location: "Bin 7",
  });
});

test("A purchased part exposes a buying setup, a made part exposes production instead and both return to stock", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { api, buyerId, vendorId, stock } = await fixture({
    request,
    context,
    baseURL,
  });
  const project = crypto.randomUUID(),
    url = "/api/project-engine/projects/" + project;
  let expectedRevision = null;
  const write = async (path, data) => {
    const result = await api.post(url + path, {
      headers: { origin: baseURL },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(result.ok(), await result.text()).toBe(true);
    const response = await result.json();
    expectedRevision = response.revision;
    return response;
  };
  await write("", { name: "Stock setup" });
  const link = async (name, supply) => {
    const { itemId } = await write("/items", {
      details: { name, fields: { supply } },
    });
    return (
      "/inventory.html?" +
      new URLSearchParams({ project, item: itemId }) +
      "#stock"
    );
  };
  const buy = await link("Angular bearing", "purchased");
  const make = await link("Bearing holder", "made");
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(buy);
  const dialog = page.getByRole("dialog");
  await expect(field(dialog, "Name")).toHaveValue("Angular bearing");
  await expect(field(dialog, "Reorder quantity")).toHaveCount(0);
  await field(dialog, "Opening quantity").fill("12");
  await field(dialog, "Minimum stock").fill("5");
  await field(dialog, "Purchase quantity").fill("10");
  await field(dialog, "Preferred vendor").selectOption(vendorId);
  await field(dialog, "Purchasing owner").selectOption(buyerId);
  expect(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(
    true,
  );
  await button(dialog, "Add item").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".stock-detail")).toContainText("10 pcs");
  expect((await stock()).items[0]).toMatchObject({
    buyerId,
    vendorId,
    purchased: true,
    purchaseQty: 10,
    made: false,
  });
  const partId = (await stock()).items[0].partId;
  await page.goto("/project.html?partId=" + partId + "&from=parts");
  const openInventory = page.getByRole("link", {
    name: "Inventory",
    exact: true,
  });
  await expect(openInventory).toBeVisible();
  await openInventory.click();
  await expect(button(page, "Back to stock")).toBeVisible();
  await button(page, "Edit item").click();
  await expect(field(dialog, "Purchase quantity")).toHaveValue("10");
  await field(dialog, "Purchase quantity").fill("0");
  await field(dialog, "Purchasing owner").selectOption("");
  await button(dialog, "Save item").click();
  await expect(dialog).toHaveCount(0);
  expect((await stock()).items[0]).toMatchObject({
    purchaseQty: 0,
    buyerId: "",
  });
  await button(page, "Back to stock").click();
  await expect(
    page.getByRole("link", { name: "Angular bearing" }),
  ).toBeVisible();
  await page.goto(make);
  await expect(field(dialog, "Name")).toHaveValue("Bearing holder");
  await expect(field(dialog, "Purchase quantity")).toHaveCount(0);
  await expect(field(dialog, "Purchasing owner")).toHaveCount(0);
  await expect(field(dialog, "Reorder quantity")).toBeVisible();
  await button(dialog, "Add item").click();
  await button(page, "Back to stock").click();
  await expect(
    page.getByRole("link", { name: "Bearing holder" }),
  ).toBeVisible();
  expect((await stock()).orders).toEqual([]);
});
