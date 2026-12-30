import { expect, test } from "@playwright/test";

test("Overview tabs keep each queue's search and open the first queue with pending work", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.slow();
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const write = async (command) => {
    const path = "/api/inventory";
    const { revision } = await (await context.request.get(path)).json();
    const response = await context.request.post(path, {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        ...command,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "F-38",
      name: "Fixture base",
      unit: "pcs",
      initialQuantity: 0,
    },
  });
  const order = (source, reference) =>
    write({
      action: "recordCustomerOrder",
      source,
      name: "Sample Tooling",
      stockId: itemId,
      reference,
      quantity: 2,
    });
  const { customerOrderId } = await order("customer", "PO-234");
  await order("internal", "Tooling-25");
  const board = page.locator(".workflow-board");
  const active = board.getByRole("tabpanel");
  const tab = (name) => board.getByRole("tab", { name, exact: true });
  const search = board.getByRole("searchbox");
  const totals = board.getByRole("navigation", { name: "Queue totals" });
  await page.goto("/inventory.html#order-overview");
  await expect(totals.getByRole("link")).toHaveCount(4);
  await expect(tab("Open customer lines (1)")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(active).toHaveCount(1);
  await expect(active.getByRole("link", { name: /PO-234/ })).toHaveAttribute(
    "href",
    "/inventory.html?customerOrder=" +
      customerOrderId +
      "&orderTab=progress#customer-orders",
  );
  await search.fill("unmatched");
  await expect(active).toContainText("No matching records.");
  await tab("Open customer lines (1)").press("ArrowRight");
  await expect(tab("Open internal work (1)")).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("Tooling-25");
  await expect(active).toContainText("Tooling-25");
  await tab("Open customer lines (1)").click();
  await expect(search).toHaveValue("unmatched");
  await tab("Quotes in progress (0)").click();
  await expect(
    active.getByRole("link", { name: "New customer quote" }),
  ).toHaveAttribute("href", "/inventory.html?quote=new#quotes");
  await tab("Open internal work (1)").click();
  await expect(search).toHaveValue("Tooling-25");

  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/inventory.html#shipping");
  await expect(tab("Waiting on work or stock (1)")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(totals.getByRole("link")).toHaveCount(4);
  await expect(
    totals.getByRole("link", { name: /Draft invoices/ }),
  ).toHaveAttribute("href", "/inventory.html?stage=draft#invoices");
  await expect(active.getByRole("link", { name: /PO-234/ })).toHaveAttribute(
    "href",
    "/inventory.html?customerOrder=" +
      customerOrderId +
      "&orderTab=shipping&stage=waiting#ready-to-ship",
  );
  await tab("Waiting on work or stock (1)").press("Home");
  await expect(active).toContainText("No orders ready to ship.");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);

  for (const query of ["", "?queue=inspection"]) {
    await page.goto("/inventory.html" + query + "#production-overview");
    await expect(search).toHaveAccessibleName("Search active work");
    await expect(board.getByRole("tablist")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
