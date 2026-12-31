import { test, expect } from "@playwright/test";
import { finishDate } from "../assets/quote-model.js";
test("department homes share orders and respect the signed-in account preference and direct links", async ({
  page,
  context,
  request,
  baseURL,
}, testInfo) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  test.slow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/items.html");
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Departments" }).click();
  const select = page.getByLabel("Department", { exact: true });
  const desk = page.locator(".department-body");
  await expect(select).toHaveValue("management");
  await expect(desk).toBeVisible();
  for (const key of [
    "machining",
    "assembly",
    "engineering",
    "sales",
    "purchasing",
    "shipping",
    "management",
    "accounting",
  ]) {
    await select.selectOption(key);
    await expect(desk).toBeVisible();
    await expect(page.locator(".department-problem")).toBeEmpty();
    await expect(select).toHaveValue(key);
  }
  await page.getByRole("button", { name: "Make Accounting my home" }).click();
  await expect(page.getByRole("button", { name: "Reset home" })).toBeVisible();
  await page.goto("/");
  await expect(select).toHaveValue("accounting");
  await expect(desk).toContainText("No draft invoices");
  const write = async (data) => {
    const { revision } = await (
      await context.request.get("/api/inventory")
    ).json();
    const response = await context.request.post("/api/inventory", {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { itemId } = await write({
    action: "saveItem",
    item: {
      sku: "SK-142",
      name: "Fixture plate",
      unit: "pcs",
      initialQuantity: 4,
      unitCents: 6000,
      leadDays: 5,
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const { quoteId } = await write({
    action: "saveQuote",
    quote: {
      valid: finishDate(today, 30),
      requested: finishDate(today, 14),
      customer: "Sample Tooling",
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
    reference: "PO-14",
  });
  const { customerOrderId } = await write({
    action: "convertQuote",
    quoteId,
    dueDate: finishDate(today, 14),
    reviewedReady: quotes[0].ready,
    reviewedStock: 2,
  });
  await page.goto("/departments.html?department=shipping#ready");
  await expect(desk).toContainText("Sample Tooling");
  await expect(
    desk.getByRole("link", { name: "Review shipment" }),
  ).toHaveAttribute(
    "href",
    "/inventory.html?customerOrder=" +
      customerOrderId +
      "&orderTab=shipping#customer-orders",
  );
  await write({ action: "fulfillCustomerOrder", customerOrderId, quantity: 2 });
  await page.goto("/");
  await expect(desk).toContainText("INV-1001");
  for (const width of [320, 390, 1152, 1330, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(1);
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath("accounting-" + width + ".png"),
      });
  }
  for (const name of ["Mark issued", "Mark paid"]) {
    await desk.getByRole("button", { name }).click();
    await page.getByRole("dialog").getByRole("button", { name }).click();
    await expect(page.locator(".department-feedback")).toContainText(
      "INV-1001 updated.",
    );
  }
  await expect(desk.getByRole("link", { name: /Paid *1/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    (await (await context.request.get("/api/inventory")).json()).invoices[0]
      .stage,
  ).toBe("paid");
  await page.getByRole("button", { name: "Reset home" }).click();
  await expect(
    page.getByRole("button", { name: "Make Accounting my home" }),
  ).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/inventory\.html#quotes$/);
  expect(errors).toEqual([]);
});

test("an invited machinist starts on the machining queue and can browse other departments without their editing controls", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const headers = { cookie, origin: baseURL };
  const email = "operator@example.test",
    password = "disposable-operator-test";
  const team = await (await request.get("/api/team", { headers })).json();
  const id = team.people[1].id;
  const edit = async (revision, action, values) => {
    const response = await request.post("/api/team", {
      headers,
      data: {
        kind: "people",
        id,
        action,
        expectedRevision: revision,
        ...values,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const assigned = await edit(team.revision, "departments", {
    departments: ["Machining"],
  });
  const invitation = await edit(assigned.revision, "invite", { email });
  const token = new URL(invitation.inviteUrl).hash.slice(8);
  expect(
    (
      await request.post("/api/team/activate", {
        headers: { origin: baseURL },
        data: { token, password },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await context.request.post("/api/accounts", {
        headers: { origin: baseURL },
        data: { action: "login", email, password },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/");
  const select = page.getByLabel("Department", { exact: true });
  await expect(select).toHaveValue("machining");
  await expect(page.locator(".department-body")).toContainText("My work");
  await select.selectOption("sales");
  await expect(page.locator(".department-body")).toContainText("Drafts");
  await expect(page.locator("#identity")).toContainText("View only");
  await expect(
    page.getByRole("link", { name: "New customer quote" }),
  ).toHaveCount(0);
  await select.selectOption("engineering");
  await expect(page.locator(".department-body")).toContainText("Assemblies");
  await page.getByRole("button", { name: "Make Engineering my home" }).click();
  await expect(page.getByRole("button", { name: "Reset home" })).toBeVisible();
  await page.goto("/");
  await expect(select).toHaveValue("engineering");
  await page.goto("/departments.html?department=machining#free");
  await expect(page.getByRole("link", { name: /Unclaimed/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto("/");
  await expect(select).toHaveValue("engineering");

  await page.getByRole("link", { name: "Engineering inbox" }).click();
  const person = page.getByRole("combobox", { name: "Person", exact: true });
  await expect(person).toHaveValue(id);
  for (const view of ["questions", "changes", "reviews", "responsibilities"]) {
    await page.goto("/tasks.html?view=" + view);
    await expect(person).toHaveValue(id);
    await expect(
      page.getByRole("button", { name: "User", exact: true }),
    ).toBeVisible();
  }
  await person.selectOption("all");
  await expect(
    page.getByRole("checkbox", { name: /Select all visible/ }),
  ).toHaveCount(0);
});
