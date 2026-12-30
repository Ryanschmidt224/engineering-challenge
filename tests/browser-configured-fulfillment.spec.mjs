import { expect, test } from "@playwright/test";
import { setupConfiguration } from "./helpers/configuration.mjs";
import { shopDate } from "../assets/order-schedule.js";
import { finishDate } from "../assets/quote-model.js";

test("a configured backorder shows exact picks, partial shipment and the remaining bottleneck on a phone", async ({
  context,
  page,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  const { read, post, rule, items } = await setupConfiguration({
    context,
    page,
    request,
    baseURL,
  });
  await post({ action: "saveItem", item: { ...items[0], sku: "BIN-101" } });
  const {
    configurations: [{ id, revision }],
  } = await post({ action: "saveConfiguration", configuration: rule });
  const date = shopDate(),
    valid = finishDate(date, 30);
  const {
    quoteId,
    quotes: [q],
  } = await post({
    action: "saveQuote",
    date,
    quote: {
      customer: "Test equipment",
      valid,
      lines: [
        {
          kind: "configured",
          quantity: 3,
          configuration: {
            id,
            revision,
            selection: [items[0].id, items[2].id],
          },
        },
      ],
    },
  });
  await post({ action: "sendQuote", quoteId, date });
  await post({ action: "acceptQuote", quoteId, date, reference: "PO-AT" });
  const { customerOrderId } = await post({
    action: "convertQuote",
    quoteId,
    date,
    lines: [
      {
        lineNo: 1,
        dueDate: valid,
        reviewedReady: q.lines[0].ready,
        reviewedStock: q.lines[0].fromStock,
      },
    ],
  });
  await page.goto(
    "/inventory.html?customerOrder=" + customerOrderId + "#customer-orders",
  );
  const row = page.locator(".customer-entry").filter({ hasText: "PO-AT" });
  await expect(row).toContainText("WO-INT-1");
  await expect(
    row.getByRole("button", { name: "Ship order", exact: true }),
  ).toHaveCount(0);
  await expect(row.getByLabel("Test quantity")).toHaveValue("2");
  await row.getByLabel("Test result").selectOption("pass");
  await row.getByRole("button", { name: "Record result" }).click();
  await expect(row).toContainText("Pick for this shipment");
  await expect(row).toContainText("2 of 3 reserved");
  await expect(row).toContainText("A101");
  await expect(row).toContainText("Stock BIN-101");
  await expect(row).toContainText("3 of 3 reserved");
  await expect(row.locator(".sale-progress")).toContainText(
    "Integration and test",
  );
  await expect(row.locator(".sale-progress")).toContainText("Bottleneck");
  await expect(row.locator(".sale-progress")).toContainText("Buy 1");
  await row.getByRole("tab", { name: "Shipping", exact: true }).click();
  await expect(row.getByLabel("Ship qty")).toHaveValue("2");
  await row.getByLabel("Ship qty").fill("1");
  await expect(row).toContainText("1 pcs · Default bin");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await row.getByRole("button", { name: "Ship order", exact: true }).click();
  await expect(row).toContainText("INV-1001");
  await expect(row).toContainText("1 of 2 reserved");
  const state = await read();
  expect(state.customerOrders).toHaveLength(1);
  expect(state.invoices).toHaveLength(1);
  expect(state.invoices[0].quantity).toBe(1);
  expect(state.items.find((i) => i.id === items[0].id).onHand).toBe(1);
  expect(state.items.find((i) => i.id === items[2].id).onHand).toBe(3);
  await row.getByRole("button", { name: "Cancel remaining quantity" }).click();
  await row.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(row).toContainText("Balance cancelled");
  expect(
    (await read()).items.every((item) => item.available === item.onHand),
  ).toBe(true);
});
