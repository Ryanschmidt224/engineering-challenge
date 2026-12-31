import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const link = (root, name) => root.getByRole("link", { name, exact: true });
const field = (root, name) => root.getByLabel(name, { exact: true });
const future = (days) =>
  new Date(Date.now() + 86400000 * days).toISOString().slice(0, 10);

async function start({ request, context, baseURL, page }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  async function write(path, command) {
    const expectedRevision = (await (await api.get(path)).json()).revision;
    const response = await api.post(path, {
      headers: { origin },
      data: { ...command, expectedRevision, operationId: crypto.randomUUID() },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  for (const name of ["North Shop", "South Shop"])
    await write("/api/team", { action: "add", kind: "vendors", name });
  const { itemId } = await write("/api/inventory", {
    action: "saveItem",
    item: { sku: "P101", name: "Square", unit: "pcs", initialQuantity: 2 },
  });
  await page.goto("/inventory.html#quotes");
  await page
    .getByRole("tab", { name: "Quote requests to vendors", exact: true })
    .click();

  await link(page, "New").click();
  await field(page, "Stock item").selectOption(itemId);
  await field(page, "Quantity").fill("25");
  await field(page, "Revision").fill("A");
  await field(page, "Reply by").fill(future(5));
  await field(page, "Instructions for vendors").fill(
    "Inspect the finished bore.",
  );
  for (const name of ["North Shop", "South Shop"])
    await field(page, name).check();
}
async function issue(page) {
  await button(page, "Review request").click();
  await button(page, "Create vendor links").click();
  return field(page, "Private link for North Shop").inputValue();
}

test("A private RFQ receives separate offers and converts approved pricing to one PO draft", async ({
  page,
  context,
  request,
  baseURL,
  browser,
}, info) => {
  await start({ page, context, request, baseURL });
  await field(page, "PartCheck complete").check();
  await field(page, "PartCheck notes (internal)").fill(
    "Geometry matches our master.",
  );
  await button(page, "Save draft").click();
  await button(page, "Edit draft").click();
  await expect(field(page, "PartCheck complete")).toBeChecked();
  const url = await issue(page);
  const second = await field(page, "Private link for South Shop").inputValue();
  expect(url).not.toBe(second);
  const vendor = await browser.newPage({
    viewport: { width: 390, height: 800 },
  });
  try {
    await vendor.goto(url);
    await expect(vendor.getByText("Inspect the finished bore.")).toBeVisible();
    await expect(vendor).toHaveURL(/\/vendor\.html$/);
    await expect(vendor.locator("body")).not.toContainText("South Shop");
    await expect(vendor.locator("body")).not.toContainText(
      "Geometry matches our master.",
    );
    await field(vendor, "Unit price (USD)").fill("51.25");
    await field(vendor, "Lead time (days)").fill("12");
    await field(vendor, "Terms and exceptions").fill("Includes a certificate.");
    await field(vendor, "Attach PDF (up to 128 KB)")
      .first()
      .setInputFiles({
        name: "Offer.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\nOffer\n%%EOF\n"),
      });
    await field(vendor, "Message").fill("Please confirm surface finish.");
    // An unrelated inventory edit changes the ledger revision. Review the
    // new state with the original text and attachment still in the form.
    const updated = await (await context.request.get("/api/inventory")).json();
    const changed = await context.request.post("/api/inventory", {
      headers: { origin: new URL(baseURL).origin },
      data: {
        action: "saveItem",
        operationId: crypto.randomUUID(),
        expectedRevision: updated.revision,
        item: {
          sku: "P102",
          name: "Another part",
          unit: "pcs",
          initialQuantity: 5,
        },
      },
    });
    expect(changed.ok()).toBe(true);
    await button(vendor, "Submit quote").click();
    await expect(vendor.locator("#vp-error")).toContainText(
      "Your response was not saved",
    );
    await expect(field(vendor, "Unit price (USD)")).toHaveValue("51.25");
    await button(vendor, "Submit quote").click();
    await expect(vendor.locator("#vp-notice")).toHaveText("Quote recorded.");
    await expect(field(vendor, "Message")).toHaveValue(
      "Please confirm surface finish.",
    );
    await button(vendor, "Send message").click();
    await expect(vendor.locator("#vp-notice")).toHaveText("Message sent.");
    expect(
      await vendor.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await vendor.screenshot({
      path: info.outputPath("vendor.png"),
      fullPage: true,
    });
    await vendor.goto(second);
    await expect(field(vendor, "Lead time (days)")).toBeVisible();
    await expect(vendor.locator("body")).not.toContainText("North Shop");
    await expect(vendor.locator("body")).not.toContainText("Offer.pdf");
    await expect(vendor.locator("body")).not.toContainText(
      "Please confirm surface finish.",
    );
    await field(vendor, "Unit price (USD)").fill("68");
    await field(vendor, "Lead time (days)").fill("6");
    await button(vendor, "Submit quote").click();
    await expect(vendor.locator("#vp-notice")).toHaveText("Quote recorded.");
    await page.goto("/inventory.html?rfq=#quotes");
    await expect(link(page, "2 of 2 replied")).toBeVisible();
    await page.screenshot({ path: info.outputPath("register.png") });
    await link(page, "Compare bids").click();
    await expect(page.getByText("$1,281.25", { exact: true })).toBeVisible();
    await button(page, "North Shop").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button(page, "Offer.pdf").click(),
    ]);
    expect(download.suggestedFilename()).toBe("Offer.pdf");
    await expect(
      page.getByText("Please confirm surface finish."),
    ).toBeVisible();
    await page.getByText("Private notes", { exact: true }).click();
    await field(page, "Private buyer note").fill("Review the internal margin.");
    await button(page, "Save private note").click();
    await expect(page.getByText("Review the internal margin.")).toBeVisible();
    await vendor.goto(url);
    await expect(vendor.getByText("Includes a certificate.")).toBeVisible();
    await expect(vendor.locator("body")).not.toContainText(
      "Review the internal margin.",
    );
    await expect(vendor.locator("body")).not.toContainText("$68.00");
    await button(page, "Quotes").click();
    await button(page, "Select quote").first().click();
    await expect(page.getByText("Geometry matches our master.")).toBeVisible();
    for (const label of [
      "Request approval",
      "Approve engineering",
      "Approve purchase",
    ])
      await button(page, label).click();
    await field(page, "Requested delivery").fill(future(14));
    await button(page, "Create PO draft").click();
    await link(page, "Open purchase order").click();
    await expect(
      page.getByText("North Shop", { exact: true }).first(),
    ).toBeVisible();
    const state = await (await context.request.get("/api/inventory")).json();
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0].status).toBe("draft");
    await page.goto("/inventory.html?rfq=#quotes");
    await expect(button(page, "In process")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(link(page, "View PO")).toHaveCount(0);
    await button(page, "Complete").click();
    await expect(link(page, "View PO")).toHaveAttribute(
      "href",
      "/inventory.html?order=" + state.orders[0].id + "#orders",
    );
    expect(state.orders[0].lines[0].unitCents).toBe(5125);
    expect(state.items.find((i) => i.sku === "P101").onHand).toBe(2);
  } finally {
    await vendor.close();
  }
});

test("Holding and replacing a package retires invitations and retains earlier vendor records", async ({
  page,
  context,
  request,
  baseURL,
  browser,
}) => {
  await start({ page, context, request, baseURL });
  const previous = await issue(page);
  await button(page, "Vendors").click();
  await page.getByText("Record vendor quote", { exact: true }).first().click();
  await field(page, "Unit price (USD)").fill("36.50");
  await field(page, "Lead time (days)").fill("10");
  await field(page, "Terms and exceptions").fill("Original offer.");
  await button(page, "Record vendor quote").click();
  await expect(
    page.getByText("Original offer.", { exact: true }),
  ).toBeVisible();
  await page.getByText("Hold or close request", { exact: true }).click();
  await button(page, "Place on hold").click();
  await expect(page.getByText(/This request is on hold/)).toBeVisible();
  const v = await browser.newPage();
  try {
    await v.goto(previous);
    await expect(v.getByText(/On hold/)).toBeVisible();
    await expect(button(v, "Submit revised quote")).toHaveCount(0);
    await expect(button(v, "Send message")).toHaveCount(0);
    await button(page, "Revise package").click();
    await field(page, "Revision").fill("B");
    await field(page, "Instructions for vendors").fill("New bore location.");
    const next = await issue(page);
    expect(next).not.toBe(previous);
    await v.goto(next);
    await expect(v.getByText("New bore location.")).toBeVisible();
    await expect(v.getByText("Original offer.")).toHaveCount(0);
    await v.goto(previous);
    await expect(
      v.getByRole("heading", { name: "Request unavailable" }),
    ).toBeVisible();
    await button(page, "History").click();
    await page.getByText("Package 1 · Rev A", { exact: true }).first().click();
    await page.locator("summary").filter({ hasText: "North Shop" }).click();
    await expect(
      page.getByText("Original offer.", { exact: true }),
    ).toBeVisible();
  } finally {
    await v.close();
  }
});

async function approveAndPlace(page, api, baseURL) {
  await button(page, "Vendors").click();
  await page.getByText("Record vendor quote", { exact: true }).first().click();
  await field(page, "Unit price (USD)").fill("18.50");
  await field(page, "Lead time (days)").fill("10");
  await button(page, "Record vendor quote").click();
  await expect(
    page.getByText("Quote recorded.", { exact: true }),
  ).toBeVisible();
  await button(page, "Quotes").click();
  for (const label of [
    "Select quote",
    "Request approval",
    "Approve engineering",
    "Approve purchase",
  ])
    await button(page, label).click();
  await field(page, "Requested delivery").fill(future(20));
  await button(page, "Create PO draft").click();
  await expect(link(page, "Open purchase order")).toBeVisible();
  const {
    revision,
    rfqs: [r],
  } = await (await api.get("/api/inventory")).json();
  const changed = await api.post("/api/inventory", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      action: "place",
      orderId: r.orderId,
      operationId: crypto.randomUUID(),
      expectedRevision: revision,
    },
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  return r;
}

test("Revising a PO retains the first order, requires new approval and stops after shipping", async ({
  page,
  context,
  request,
  baseURL,
  browser,
}) => {
  await start({ page, context, request, baseURL });
  await issue(page);
  const api = context.request;
  const original = await approveAndPlace(page, api, baseURL);
  await page.reload();
  await page.getByText("Revise after PO creation", { exact: true }).click();
  await field(page, "Reason for cancelling").fill(
    "Replace the original bore size.",
  );
  await page
    .getByRole("checkbox", { name: /I understand this cancels/ })
    .check();
  await button(page, "Cancel PO and revise").click();
  await expect(link(page, "View cancelled PO")).toBeVisible();
  await button(page, "Revise package").click();
  await expect(field(page, "Stock item")).toBeDisabled();
  await expect(field(page, "South Shop")).toHaveCount(0);
  await field(page, "Revision").fill("B");
  await field(page, "Instructions for vendors").fill("Revised hole size.");
  await issue(page);
  const revised = await approveAndPlace(page, api, baseURL);
  expect(revised.orderId).not.toEqual(original.orderId);
  const state = await (await api.get("/api/inventory")).json();
  expect(state.orders.find((o) => o.id === original.orderId).status).toBe(
    "cancelled",
  );
  expect(state.orders.find((o) => o.id === revised.orderId).rfqRevision).toBe(
    "B",
  );
  await page.goto("/inventory.html?order=" + revised.orderId + "#orders");
  await button(page, "Vendor portal").click();
  const panel = page.locator(".vendor-buyer");
  await field(panel, "Contact name").fill("Chris");
  await field(panel, "Contact email").fill("chris@example.test");
  await expect(field(panel, "Revision")).toHaveValue("B");
  await expect(field(panel, "Instructions for vendor")).toHaveValue(
    "Revised hole size.",
  );
  await button(panel, "Create vendor link").click();
  const poURL = await field(panel, "Vendor link").inputValue();
  const supplier = await browser.newPage();
  try {
    await supplier.goto(poURL);
    // Leave the owner's cancellation form open while the supplier ships.
    // The server must refuse the stale action even before the UI refreshes.
    await page.goto("/inventory.html?rfq=" + revised.id + "#quotes");
    await page.getByText("Revise after PO creation", { exact: true }).click();
    await field(page, "Reason for cancelling").fill("Revision requested.");
    await page
      .getByRole("checkbox", { name: /I understand this cancels/ })
      .check();
    await field(supplier, "Promised ship date").fill(future(10));
    await button(supplier, "Confirm PO & Rev B").click();
    await field(supplier, "Quantity to ship").fill("2");
    await field(supplier, "Carrier or tracking").fill("Carrier 22");
    await button(supplier, "Record shipment").click();
    await expect(field(supplier, "Quantity to ship")).toHaveValue("23");
    const blocked = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/inventory" &&
        r.request().method() === "POST",
    );
    await button(page, "Cancel PO and revise").click();
    expect((await blocked).status()).toBe(409);
    await page.reload();
    await expect(
      page.getByText(/Shipment or receiving has started/),
    ).toBeVisible();
    await expect(button(page, "Cancel PO and revise")).toHaveCount(0);
  } finally {
    await supplier.close();
  }
});
