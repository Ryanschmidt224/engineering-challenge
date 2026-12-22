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
