import { test, expect } from "@playwright/test";

test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
});

function writer(context, baseURL) {
  return async (path, data) => {
    const response = await context.request.post(path, {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
}

test("Knowledge searches saved notes, opens the exact part and retains legacy lesson URLs", async ({
  page,
  context,
  baseURL,
}) => {
  const post = writer(context, baseURL);
  const { itemId } = await post("/api/project-engine/library", {
    details: { name: "Bearing housing", part_number: "TH440" },
    assignNumber: false,
  });
  const directory = await (
    await context.request.get("/api/project-engine/library")
  ).json();
  const { partId } = directory.items.find((row) => row.itemId === itemId);
  expect(partId).toMatch(/^[a-f0-9]{32}$/);
  const bit = crypto.randomUUID();
  await post("/api/lessons-learned", {
    record: {
      id: bit,
      happened: "Check the bore\nCheck TH440.",
      steps: [],
      resolution: { text: "Repeat after unclamping.", quality: "yes" },
    },
  });
  await page.goto("/knowledge.html");
  const search = page.getByRole("searchbox", { name: "Search all knowledge" });
  await search.fill("unclamping bearing");
  const row = page.getByRole("row").filter({ hasText: "Check the bore" });
  await expect(row.getByRole("link", { name: "TH440" })).toHaveAttribute(
    "href",
    new RegExp("partId=" + partId),
  );
  await expect(row.getByRole("link", { name: "TH440" })).toHaveAttribute(
    "href",
    /[?&]from=parts(&|$)/,
  );
  await search.fill("TH440");
  await expect(page.getByRole("link", { name: "Bearing housing" })).toHaveCount(
    0,
  );
  await row.getByRole("link", { name: "TH440" }).click();
  await expect(page).toHaveURL(new RegExp("partId=" + partId));
  await expect(page.locator(".project-part-overview")).toContainText("TH440");
  await expect(
    page.locator(".project-tree, .project-build-controls"),
  ).toHaveCount(0);
  await page.goto("/knowledge.html");
  await row.getByRole("link", { name: "Check the bore" }).click();
  await expect(page.locator(".ib-view__title")).toHaveText("Check the bore");
  await page.goto("/knowledge.html?bit=" + bit);
  await expect(page.locator(".ib-view__title")).toHaveText("Check the bore");
  await page.goto("/knowledge.html");
  await page.getByRole("button", { name: "+ Add lesson", exact: true }).click();
  await expect(
    page.getByLabel("What happened?", { exact: true }),
  ).toBeVisible();
});

test("All knowledge and Reference keep documents and exclude parts and assemblies from search", async ({
  page,
  context,
  baseURL,
}) => {
  const post = writer(context, baseURL);
  await post("/api/project-engine/library", {
    details: { name: "Loose bushing", part_number: "GX301" },
    assignNumber: false,
  });
  const project = "/api/project-engine/projects/" + crypto.randomUUID();
  const created = await post(project, { name: "Test spindle" });
  const assembly = await post(project + "/items", {
    expectedRevision: created.revision,
    details: { name: "Spindle unit", is_assembly: true, part_number: "GX302" },
    assignNumber: false,
  });
  const shaft = await post(project + "/items", {
    expectedRevision: assembly.revision,
    parentId: assembly.occurrenceId,
    details: { name: "Spindle shaft", part_number: "GX303" },
    assignNumber: false,
  });
  await post(project + "/items", {
    expectedRevision: shaft.revision,
    details: {
      name: "Lubrication guide",
      kind: "document",
      part_number: "GX304",
    },
    assignNumber: false,
  });
  await page.goto("/knowledge.html");
  for (const name of ["All knowledge", "Reference"]) {
    if (name === "Reference")
      await page.getByRole("link", { name, exact: true }).click();
    const table = page.getByRole("table", { name, exact: true });
    const guide = table.getByRole("link", { name: "Lubrication guide" });
    await expect(guide).toBeVisible();
    await expect(
      table.getByRole("cell", { name: "Part reference" }),
    ).toHaveCount(0);
    const search = page.getByRole("searchbox", {
      name: name === "Reference" ? "Search references" : "Search all knowledge",
    });
    await search.fill("GX30");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(guide).toBeVisible();
    await search.fill("Spindle shaft");
    await expect(table).toContainText("No matching entries.");
    await search.clear();
  }
});

test("Knowledge opens reference tools and both shop calculators on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto("/knowledge.html");
  await page.getByRole("link", { name: "Reference", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search references" });
  await search.fill("gauge");
  await page.getByRole("link", { name: "Sheet metal" }).click();
  await expect(page.getByLabel("Thickness units")).toBeVisible();
  await page.getByRole("button", { name: "Back to Reference" }).click();
  await expect(search).toHaveValue("gauge");
  await page.getByRole("link", { name: "All knowledge" }).click();
  await page.getByRole("link", { name: "Inches and millimeters" }).click();
  await expect(page.locator(".calculator-output")).toHaveText("1 in");
  await page
    .getByRole("combobox", { name: "From", exact: true })
    .selectOption("in");
  await page.getByLabel("Length", { exact: true }).fill("2");
  await expect(page.locator(".calculator-output")).toHaveText("50.8 mm");
  await page.getByRole("button", { name: "Back to Calculators" }).click();
  await page.getByRole("button", { name: "Open Total machining time" }).click();
  await page.getByLabel("Part quantity").fill("0.5");
  await expect(page.locator(".calculator-output")).toContainText(
    "positive whole",
  );
  await page.getByLabel("Part quantity").fill("20");
  await expect(page.locator(".calculator-output")).toHaveText("120 min · 2 hr");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
});

test("Quote to shipment is searchable, explains both routes and leads to order screens", async ({
  page,
}, testInfo) => {
  await page.goto("/knowledge.html");
  const guide = page.getByRole("link", { name: "From quote to shipment" });
  await expect(
    page.locator(".knowledge-directory tbody tr").first(),
  ).toContainText("From quote to shipment");
  await page
    .getByRole("searchbox", { name: "Search all knowledge" })
    .fill("flowchart order shipping");
  await guide.click();
  await expect(page).toHaveURL(/knowledge\.html\?view=quote-to-ship/);
  const article = page.getByRole("article");
  await expect(
    article.getByRole("heading", { name: "From quote to shipment" }),
  ).toBeVisible();
  await expect(
    article.getByRole("heading", { name: "Yes · All four available" }),
  ).toBeVisible();
  await expect(
    article.getByRole("heading", { name: "No · Only one available" }),
  ).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath("quote-to-shipment.png"),
  });
  const shortage = article
    .locator("summary")
    .filter({ hasText: "Find the shortage" });
  await shortage.focus();
  await shortage.press("Enter");
  await expect(article.getByText(/1 more A1a/)).toBeVisible();
  await expect(article.getByText(/Mark accepted/)).toBeHidden();
  await page.setViewportSize({ width: 360, height: 800 });
  await article.getByRole("button", { name: "Expand all" }).click();
  await expect(article.getByText(/Mark accepted/)).toBeVisible();
  await expect(article.getByText(/Confirm order once/)).toBeVisible();
  await expect(article.getByText(/Ship qty/)).toBeVisible();
  await expect(article.getByText(/Mark paid/)).toBeVisible();
  await expect(article.getByText(/Close sale/)).toBeVisible();
  for (const [screen, hash] of [
    ["Quotes", "quotes"],
    ["Customer orders", "customer-orders"],
    ["Work Orders", "manufacturing"],
    ["Plan supply", "planning"],
    ["Purchase orders", "orders"],
    ["Receiving", "receiving"],
  ]) {
    await expect(
      article
        .getByRole("link", { name: "Open " + screen, exact: true })
        .first(),
    ).toHaveAttribute("href", "/inventory.html#" + hash);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await article.getByRole("button", { name: "Collapse all" }).click();
  await expect(article.locator("details[open]")).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath("quote-to-shipment-phone.png"),
  });
  await article
    .locator("summary")
    .filter({ hasText: "Prepare a quote" })
    .click();
  await article.getByRole("link", { name: "Open Quotes" }).click();
  await expect(
    page.getByRole("link", { name: "New customer quote", exact: true }),
  ).toBeVisible();
  await expect(guide).toHaveCount(0);
  await page
    .getByRole("link", { name: "New customer quote", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "New customer quote", exact: true }),
  ).toBeVisible();
  await expect(guide).toHaveCount(0);
  await page.locator(".ui-site-account").click();
  await page.getByRole("menuitem", { name: "Resources" }).click();
  await page
    .getByRole("dialog", { name: "Resources" })
    .getByRole("link", { name: "Knowledge", exact: true })
    .click();
  await guide.click();
  await expect(
    article.getByRole("button", { name: "Expand all" }),
  ).toBeVisible();
});

test("The shipping guide keeps buying instructions readable when purchasing is hidden", async ({
  page,
  context,
  baseURL,
}) => {
  const endpoint = "/api/project-engine/settings";
  const current = await (await context.request.get(endpoint)).json();
  const saved = await context.request.patch(endpoint, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      expectedRevision: current.revision,
      value: { ...current, showPurchasing: false },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.goto("/knowledge.html?view=quote-to-ship");
  const article = page.getByRole("article");
  await article.getByRole("button", { name: "Expand all" }).click();
  await expect(article.getByText(/Some links are hidden/)).toBeVisible();
  await expect(
    article.getByText(/only the quantity that arrived/),
  ).toBeVisible();
  await expect(
    article.getByRole("link", { name: "Open Receiving" }),
  ).toHaveCount(0);
  await expect(
    article.getByRole("link", { name: "Open Quotes" }).first(),
  ).toBeVisible();
});

test("The Parts guide is searchable by earlier names and explains stock and assembly consequences on phones", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/knowledge.html");
  const search = page.getByRole("searchbox", { name: "Search all knowledge" });
  const shortcut = page.getByRole("link", {
    name: "Parts, assemblies and collections",
  });
  for (const query of [
    "projects workshop",
    "common stock replenishment",
    "collections BOM",
    "revision where used",
  ]) {
    await search.fill(query);
    await expect(shortcut).toBeVisible();
  }
  await shortcut.click();
  const article = page.getByRole("article");
  await expect(
    article.getByRole("link", { name: "Original records" }),
  ).toHaveAttribute("href", "/project.html?view=originals");
  await article.getByRole("button", { name: "Expand all" }).click();
  await expect(article.getByText(/immediate shortage is one/)).toBeVisible();
  await expect(article.getByText(/six copper rings/)).toBeVisible();
  await expect(
    article.getByText(/two assemblies use revision B/),
  ).toBeVisible();
  await expect(
    article.getByRole("link", { name: "Open common stock" }),
  ).toHaveAttribute("href", "/items.html?category=commonStock");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await article.getByRole("button", { name: "Collapse all" }).click();
  await expect(article.locator("details[open]")).toHaveCount(0);
});
