import { expect, test } from "@playwright/test";
import { finishDate } from "../assets/quote-model.js";

const search = "Search BuildingSchmidt";

async function setup({ request, context, baseURL }, mode = "engine") {
  const { cookie } = await (
    await request.post("/__test__/reset?" + mode + "=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  return async (path, body) => {
    const expectedRevision =
      path === "/api/inventory"
        ? (await (await api.get(path)).json()).revision
        : null;
    const response = await api.post(path, {
      headers: { origin: baseURL },
      data: { ...body, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
}

test("Workspace search opens exact records from another page without a background index", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const post = await setup({ request, context, baseURL });
  await post("/api/project-engine/library", {
    details: { name: "Slide <housing>", part_number: "HX493" },
    assignNumber: false,
  });
  const lessonId = crypto.randomUUID();
  await post("/api/lessons-learned", {
    record: {
      id: lessonId,
      happened: "Uneven bore",
      steps: [],
      resolution: { text: "Check HX493 after unclamping.", quality: "yes" },
    },
  });
  const write = (command) => post("/api/inventory", command);
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "SS413",
      name: "Slide",
      unit: "pcs",
      initialQuantity: 4,
      unitCents: 6000,
      leadDays: 5,
    },
  });
  const { rfqId } = await write({
    action: "rfq",
    task: "draft",
    rfq: { vendors: [], scope: "finished", stockId: itemId, quantity: 1 },
  });
  const today = new Date().toISOString().slice(0, 10);
  const { quoteId } = await write({
    action: "saveQuote",
    quote: {
      customer: "Smith Tooling",
      requested: finishDate(today, 14),
      valid: finishDate(today, 30),
      stockId: itemId,
      quantity: 2,
      priority: "standard",
      material: 10,
      setup: 15,
      cycle: 20,
      rate: 85,
      service: 0,
      extra: 0,
      margin: 30,
    },
  });
  await write({ action: "sendQuote", quoteId });
  const { quotes } = await write({
    action: "acceptQuote",
    quoteId,
    reference: "ZC-77",
  });
  const { customerOrderId } = await write({
    action: "convertQuote",
    quoteId,
    dueDate: finishDate(today, 14),
    reviewedReady: quotes[0].ready,
    reviewedStock: 2,
  });
  const { invoices } = await write({
    action: "fulfillCustomerOrder",
    customerOrderId,
    quantity: 2,
  });
  const queries = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/inventory?view=search")) queries.push(r.url());
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/software.html");
  const open = page.getByRole("button", { name: search });
  await expect(open).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: search });
  const input = dialog.getByRole("searchbox");
  const link = (name) => dialog.getByRole("link", { name });
  await expect(input).toBeFocused();
  await expect(link(/^Parts Page$/)).toBeVisible();
  expect(queries).toHaveLength(0);
  await input.fill("hx493");
  await expect(link(/HX493 - Slide <housing>/)).toHaveAttribute(
    "href",
    /partId=/,
  );
  await expect(link(/Uneven bore/)).toHaveAttribute(
    "href",
    "/knowledge.html?view=lessons&bit=" + lessonId,
  );
  await input.fill("rfq-1001");
  await expect(link(/Vendor quote/)).toHaveAttribute(
    "href",
    "/inventory.html?rfq=" + rfqId + "#quotes",
  );
  await input.fill("smith customer");
  await expect(link(/^Smith Tooling Customer$/)).toHaveAttribute(
    "href",
    "/departments.html?directory=customers&q=Smith+Tooling",
  );
  await input.fill("smith quote");
  await expect(link(/Smith Tooling/)).toHaveAttribute(
    "href",
    "/inventory.html?quote=" + quoteId + "#quotes",
  );
  await input.fill("zc-77 order");
  await expect(link(/Customer order/)).toHaveAttribute(
    "href",
    "/inventory.html?customerOrder=" + customerOrderId + "#customer-orders",
  );
  await input.fill(invoices[0].number);
  await expect(link(/Invoice/)).toHaveAttribute(
    "href",
    "/inventory.html?customerOrder=" +
      customerOrderId +
      "&orderTab=invoices&invoice=" +
      invoices[0].id +
      "#invoices",
  );
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
    0,
  );
  expect(queries).toHaveLength(1);
  await input.fill("hx493");
  await input.press("ArrowDown");
  await expect(link(/HX493 - Slide/)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".project-part-overview")).toContainText("HX493", {
    timeout: 15000,
  });
});

test("Search respects Simple Mode and keeps other results when one source fails", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  await setup({ request, context, baseURL }, "simple");
  const inventory = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/inventory")) inventory.push(r.url());
  });
  await page.route("**/api/lessons-learned", (route) => route.abort(), {
    times: 1,
  });
  await page.goto("/software.html");
  await page.getByRole("button", { name: search }).click();
  const dialog = page.getByRole("dialog", { name: search });
  const input = dialog.getByRole("searchbox");
  await input.fill("millimeters");
  await expect(dialog.getByRole("status")).toContainText(
    "Could not load lessons",
  );
  await expect(
    dialog.getByRole("link", { name: /Inches and millimeters/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByRole("status")).toContainText("match");
  await expect(dialog.getByRole("button", { name: "Retry" })).toBeHidden();
  await input.fill("work orders");
  await expect(
    dialog.getByRole("link", { name: /Manufacture Page/ }),
  ).toHaveCount(0);
  await input.press("Escape");
  await expect(dialog).not.toBeAttached();
  await expect(page.getByRole("button", { name: search })).toBeFocused();
  expect(inventory).toHaveLength(0);
});

test("An invited employee can find a shared part without owner pages or edit controls", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const post = await setup({ request, context, baseURL });
  await post("/api/project-engine/library", {
    details: { name: "Clamp plate", part_number: "RC784" },
    assignNumber: false,
  });
  const team = await (await context.request.get("/api/team")).json();
  const email = "employee@example.test",
    password = "disposable-operator-test",
    headers = { origin: baseURL };
  const invitation = await context.request.post("/api/team", {
    headers,
    data: {
      kind: "people",
      action: "invite",
      id: team.people[1].id,
      email,
      expectedRevision: team.revision,
    },
  });
  expect(invitation.ok(), await invitation.text()).toBeTruthy();
  const token = new URL((await invitation.json()).inviteUrl).hash.slice(8);
  await context.clearCookies();
  expect(
    (
      await request.post("/api/team/activate", {
        headers,
        data: { token, password },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await context.request.post("/api/accounts", {
        headers,
        data: { action: "login", email, password },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/items.html");
  await page.getByRole("button", { name: search }).click();
  const dialog = page.getByRole("dialog", { name: search });
  await expect(
    dialog.getByRole("link", { name: "Parts Page", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "Website settings Page" }),
  ).toHaveCount(0);
  await dialog.getByRole("searchbox").fill("RC784");
  await dialog.getByRole("link", { name: /Clamp plate/ }).click();
  await expect(page.locator(".project-part-overview")).toContainText("RC784", {
    timeout: 15000,
  });
  await expect(
    page.getByRole("button", { name: "Edit page", exact: true }),
  ).toHaveCount(0);
});
