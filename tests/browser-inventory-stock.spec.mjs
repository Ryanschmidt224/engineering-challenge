import { expect, test } from "@playwright/test";

const button = (place, name) =>
  place.getByRole("button", { name, exact: true });
const field = (place, name) => place.getByLabel(name, { exact: true });
const dialog = (page) => page.getByRole("dialog");
const item = "Aluminum sheet";
const history = (page) => page.getByRole("table", { name: "Stock history" });

test.beforeEach(async ({ page, context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: baseURL,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/inventory.html");
  const nav = page.getByRole("navigation", {
    name: "Main navigation",
    exact: true,
  });
  await expect(
    nav.getByRole("link", { name: "Inventory", exact: true }),
  ).toHaveCount(0);
  await expect(
    nav.getByRole("link", { name: "Parts & Inventory" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No stock items yet")).toBeVisible();
});

async function addItem(page) {
  await button(page, "Add item").click();
  const editor = dialog(page);
  await field(editor, "Name").fill(item);
  await field(editor, "SKU").fill("AL-120");
  await field(editor, "Unit").fill("ft");
  await field(editor, "Location").fill("Rack B");
  await field(editor, "Opening quantity").fill("7.125");
  await field(editor, "Minimum stock").fill("6");
  await field(editor, "Unit price (USD)").fill("1.23");
  await expect(
    editor.getByRole("link", { name: /Add a vendor/ }),
  ).toHaveAttribute("href", "/website-settings.html#vendors");
  await button(editor, "Add item").click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("heading", { name: item })).toBeVisible();
}

async function adjust(page, action, quantity, reason) {
  await button(page, "Adjust stock").click();
  const editor = dialog(page);
  await field(editor, "Action").selectOption({ label: action });
  await field(
    editor,
    action === "Correction" ? "Counted quantity" : "Quantity",
  ).fill(quantity);
  await field(editor, "Reason").fill(reason);
  await button(editor, "Save adjustment").click();
}

test("stock movements, low stock and archive history survive editing and reload", async ({
  page,
  context,
}) => {
  await addItem(page);
  await expect(history(page)).toContainText("Opening balance");
  await expect(page.locator("#stock")).toContainText("$1.23");
  await button(page, "Edit item").click();
  await expect(field(dialog(page), "Unit")).not.toBeEditable();
  await field(dialog(page), "Location").fill("Shelf 12");
  await button(dialog(page), "Save item").click();
  await expect(page.locator("#stock")).toContainText("Shelf 12");
  await button(page, "Archive").click();
  await expect(dialog(page)).toContainText("Stock must be empty");
  await button(dialog(page), "Close").click();
  await adjust(page, "Issue", "1.125", "Cut to size");
  await expect(history(page)).toContainText("-1.125 ft");
  await expect(page.locator(".stock-low")).toHaveText("Low stock");
  await button(page, "Back to stock").click();
  await button(page, "Low stock").click();
  await field(page, "Search stock").fill("al-120 shelf");
  await expect(page.getByRole("link", { name: item })).toBeVisible();
  await field(page, "Search stock").fill("No matches");
  await button(page, "Reset").click();
  await page.getByRole("link", { name: item }).click();
  await adjust(page, "Receive", "2.5", "Return from job");
  await expect(history(page)).toContainText("+2.5 ft");
  await expect(page.locator(".stock-low")).toHaveCount(0);
  await adjust(page, "Correction", "0", "Cycle count");
  await expect(history(page)).toContainText("-8.5 ft");
  await button(page, "Archive").click();
  await button(dialog(page), "Archive").click();
  await expect(button(page, "Restore")).toBeVisible();
  await button(page, "Back to stock").click();
  await button(page, "Archived").click();
  await button(page, "Restore").click();
  await button(dialog(page), "Restore").click();
  await expect(page.getByRole("link", { name: item })).toHaveCount(0);
  await page.reload();
  await page.getByRole("link", { name: item }).click();
  await expect(history(page)).toContainText("Cycle count");
  const data = await (await context.request.get("/api/inventory")).json();
  expect(data.items[0]).toMatchObject({
    onHand: 0,
    archived: false,
    unitCents: 123,
    location: "Shelf 12",
  });
  expect(data.movements.map((entry) => entry.balance)).toEqual([
    7.125, 6, 8.5, 0,
  ]);
});

test("an unconfirmed adjustment retries once without adding stock twice", async ({
  page,
  context,
}) => {
  await addItem(page);
  let lost = false;
  await page.route("**/api/inventory", async (route) => {
    if (lost || route.request().method() !== "POST") return route.continue();
    lost = true;
    await route.fetch();
    await route.abort("failed");
  });
  await adjust(page, "Receive", "1.11", "Return");
  await expect(dialog(page).getByRole("alert")).not.toBeEmpty();
  await expect(field(dialog(page), "Quantity")).toHaveValue("1.11");
  await button(dialog(page), "Save adjustment").click();
  await expect(dialog(page)).toHaveCount(0);
  const data = await (await context.request.get("/api/inventory")).json();
  expect(data.items[0].onHand).toBe(8.235);
  expect(data.movements).toHaveLength(2);
});

test("stock controls fit a phone, tablet and desktop", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await addItem(page);
  await expect(page.getByRole("heading", { name: item })).toBeVisible();
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  expect(await fits()).toBe(true);
  await page.screenshot({
    path: info.outputPath("stock-detail-mobile.png"),
    fullPage: true,
  });
  await button(page, "Back to stock").click();
  for (const width of [320, 390, 640, 768, 1024, 1050, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await fits(), "width " + width).toBe(true);
    if ([320, 1280].includes(width))
      await page.screenshot({
        path: info.outputPath("stock-" + width + ".png"),
        fullPage: true,
      });
  }
});

test("a concurrent adjustment keeps the original draft and requires review", async ({
  page,
  context,
  baseURL,
}) => {
  await addItem(page);
  const saved = await (await context.request.get("/api/inventory")).json();
  const changed = await context.request.post("/api/inventory", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      action: "adjust",
      itemId: saved.items[0].id,
      delta: 1,
      reason: "Second tab",
      expectedRevision: saved.revision,
      operationId: crypto.randomUUID(),
    },
  });
  expect(changed.ok()).toBe(true);
  await adjust(page, "Issue", "3", "Cut to size");
  const editor = dialog(page);
  await expect(editor.getByRole("alert")).not.toBeEmpty();
  await expect(field(editor, "Reason")).toHaveValue("Cut to size");
  await button(editor, "Cancel").click();
  await button(page, "Refresh").click();
  await expect(history(page)).toContainText("Second tab");
  await expect(history(page)).not.toContainText("Cut to size");
  await expect(page.locator(".stock-facts")).toContainText("8.125 ft");
});

test("adding a preferred vendor in settings preserves the item being entered", async ({
  page,
  context,
}) => {
  await button(page, "Add item").click();
  const editor = dialog(page);
  await field(editor, "Name").fill("Brush");
  const next = context.waitForEvent("page");
  await editor.getByRole("link", { name: /Add a vendor/ }).click();
  const settings = await next;
  await button(settings, "Add vendor").click();
  await field(dialog(settings), "Name").fill("Supplies");
  await button(dialog(settings), "Add vendor").click();
  await expect(settings.getByRole("group", { name: "Supplies" })).toBeVisible();
  await settings.close();
  await page.bringToFront();
  await expect(field(editor, "Name")).toHaveValue("Brush");
  await field(editor, "Preferred vendor").selectOption({ label: "Supplies" });
  await button(editor, "Add item").click();
  await expect(page.locator(".stock-facts")).toContainText("Supplies");
});

test("order sizing and supplier lead time survive reload and explain a rounded proposal", async ({
  page,
}) => {
  await button(page, "Add item").click();
  const editor = dialog(page);
  await field(editor, "Name").fill("Spare shim");
  await field(editor, "Opening quantity").fill("2");
  await field(editor, "Minimum stock").fill("3");
  await field(editor, "Target stock").fill("7");
  await field(editor, "Minimum order quantity").fill("8");
  await field(editor, "Pack or batch multiple").fill("6");
  await field(editor, "Supplier lead time (workdays)").fill("15");
  await button(editor, "Add item").click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#stock")).toContainText("15 workdays");
  await page.goto("/inventory.html#planning");
  const row = page.getByRole("row").filter({ has: button(page, "Spare shim") });
  await expect(row.locator('td[data-label="Shortage"]')).toHaveText("5 pcs");
  await button(row, "Spare shim").click();
  await expect(page.locator(".planning-detail")).toContainText(
    "Minimum order8 pcs",
  );
  await expect(page.locator(".planning-detail")).toContainText(
    "Pack or batch multiple6 pcs",
  );
  await button(row, "Draft PO · 12 pcs").click();
  await expect(field(dialog(page), "Quantity")).toHaveValue("12");
});
