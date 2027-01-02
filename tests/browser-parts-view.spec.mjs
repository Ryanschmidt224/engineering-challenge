import { expect, test } from "@playwright/test";

const field = (page, name) => page.getByLabel(name, { exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (scope, name) => scope.getByRole("link", { name, exact: true });

async function setup({ request, context, baseURL }, simple = false) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  let revision = null;
  async function save(path, data) {
    const response = await context.request.post(base + path, {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const saved = await response.json();
    revision = saved.revision;
    return saved;
  }
  await save("", { name: "Inspection station" });
  const add = (part_number, name, is_tool = false) =>
    save("/items", {
      assignNumber: false,
      details: { part_number, name, is_tool },
    });
  const shaft = await add("AP2", "Drive shaft");
  await add("AP10", "Base plate");
  await add("AP12", "Gauge", true);
  return "/project.html?project=" + project + "&item=" + shaft.itemId;
}

test("Parts keeps Details and saves its docked preview and selection independently of Projects", async ({
  request,
  context,
  page,
  baseURL,
}, info) => {
  const shaft = await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1600, height: 940 });
  await page.goto(shaft);
  const image = "default-code-photo.webp";
  await field(page, "Photo library files").setInputFiles("assets/" + image);
  await expect(
    page.getByRole("region", { name: "Photo viewer" }).locator("img"),
  ).toHaveAttribute("alt", image);
  await page.goto("/items.html");
  const table = page.getByRole("table", { name: "Parts" });
  const view = field(page, "Parts view");
  const pane = field(page, "Preview pane");
  const preview = field(page, "Part preview");
  const thumbs = field(page, "Thumbnails");
  const separator = page.getByRole("separator", { name: "Preview width" });
  await expect(table).toBeVisible();
  for (const removed of [
    view,
    pane,
    thumbs,
    field(page, "Group by type"),
    button(page, "Bulk Select"),
  ])
    await expect(removed).toHaveCount(0);
  // The search box and New part button should stay adjacent.
  // Exercise both the installed default and the wider Linux fallback.
  for (const [width, font] of [
    [1440, ""],
    [1440, "DejaVu Sans"],
    [1600, ""],
  ]) {
    await page.setViewportSize({ width, height: 940 });
    await page
      .locator(".items-panel .ui-directory-toolbar *")
      .evaluateAll((controls, family) => {
        for (const control of controls) control.style.fontFamily = family;
      }, font);
    const controls = [
      field(page, "Select all filtered parts"),
      field(page, "Search parts"),
      button(page, "New part"),
      button(page, "Filter"),
      button(page, "Parts settings"),
    ];
    const bounds = await Promise.all(
      controls.map((control) => control.boundingBox()),
    );
    const center = (box) => box.y + box.height / 2;
    for (let i = 1; i < bounds.length; i++) {
      expect(bounds[i].x).toBeGreaterThan(
        bounds[i - 1].x + bounds[i - 1].width,
      );
      expect(Math.abs(center(bounds[i]) - center(bounds[0]))).toBeLessThan(2);
    }
  }
  await expect(preview).toBeVisible();
  const row = table.getByRole("row").filter({ hasText: "Drive shaft" });
  await link(table, "AP2").focus();

  await expect(preview.locator("img")).toHaveAttribute("src", /size=preview/);
  await expect
    .poll(() => preview.locator("img").evaluate((img) => img.naturalWidth))
    .toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath("parts-preview.png") });
  await expect(row.locator("img")).toHaveCount(0);
  await expect(preview.locator("img")).toBeVisible();
  await button(preview, "Close preview").click();
  await expect(preview.locator("img")).toHaveCount(0);
  await expect(table.locator("img")).toHaveCount(0);
  await button(page, "Open preview").click();
  await expect(preview.locator("img")).toHaveAttribute("src", /size=preview/);
  await link(table, "AP2").press("ArrowDown");
  await expect(link(table, "AP10")).toBeFocused();
  await expect(preview).toContainText("Base plate");
  await expect(preview.locator("img")).toHaveCount(0);
  await table.getByRole("cell", { name: "Tool", exact: true }).click();
  await expect(preview).toContainText("Gauge");
  const prior = Number(await separator.getAttribute("aria-valuenow"));
  await separator.press("ArrowLeft");
  const width = String(prior + 2);
  await expect(separator).toHaveAttribute("aria-valuenow", width);
  await page.reload();
  await expect(preview).toContainText("Gauge");
  await expect(separator).toHaveAttribute("aria-valuenow", width);
  await button(preview, "Close preview").click();
  await expect(preview).toBeHidden();
  await expect(button(page, "Open preview")).toBeFocused();
  await page.goto("/project.html");
  await expect(field(page, "Workspace view")).toHaveValue("details");
  await expect(field(page, "Group by category")).not.toBeChecked();
  await expect(thumbs).toBeChecked();
  await expect(pane).toBeChecked();
  await page.goto("/items.html");
  await expect(button(page, "Open preview")).toBeVisible();
  await expect(table).toBeVisible();
});

test("Details preserves adjustable columns, filter results and bulk owner changes", async ({
  request,
  context,
  baseURL,
  page,
}, info) => {
  await setup({ request, context, baseURL });
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("/items.html");
  const grip = page.getByRole("separator", { name: "Resize Name column" });
  await grip.press("ArrowRight");
  const width = await grip.getAttribute("aria-valuenow");
  const rows = page.locator("#items-list [data-catalog-id]");
  await expect(rows).toHaveCount(3);
  await link(rows, "Gauge").focus();
  await expect(field(page, "Part preview")).toContainText("Gauge");
  const search = field(page, "Search parts");
  await search.fill("gauge");
  await expect(rows).toHaveCount(1);
  await expect(field(page, "Part preview")).toContainText("Gauge");
  await search.fill("missing");
  await expect(rows).toHaveCount(0);
  await expect(field(page, "Part preview")).toBeHidden();
  await search.clear();
  await expect(rows).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("parts-details.png") });
  const pick = (number) => field(page, "Select " + number);
  await pick("AP2").check();
  await pick("AP10").check();
  await expect(pick("AP2")).toBeChecked();
  await expect(pick("AP10")).toBeChecked();
  await expect(grip).toHaveAttribute("aria-valuenow", width);
  await field(page, "New owner").selectOption({ label: "Wes" });
  await button(page, "Review").click();
  await button(page, "Transfer").click();
  await expect(page.locator("#items-success")).toContainText(
    "Manufacturing owner set",
  );
  await expect(rows).toHaveCount(3);
  for (const number of ["AP2", "AP10"])
    await expect(
      field(page, "Manufacturing owner for " + number).locator(
        "option:checked",
      ),
    ).toHaveText("Wes");
  await expect(field(page, "Manufacturing owner for AP12")).toHaveValue("");
  await page.locator("#items-settings").click();
  await page.getByRole("menuitem", { name: "Columns", exact: true }).click();
  await page.locator('#items-columns-choices [data-field="number"]').uncheck();
  await page.locator("#items-columns-done").click();
  await expect(link(rows, "AP2")).toHaveCount(0);
  await link(rows, "Drive shaft").focus();
  await link(rows, "Drive shaft").press("ArrowUp");
  await expect(link(rows, "Base plate")).toBeFocused();
  await expect(field(page, "Part preview")).toContainText("Base plate");
  const original = link(rows, "Drive shaft");
  const destination = new URL(await original.getAttribute("href"), baseURL);
  expect(destination.searchParams.get("from")).toBe("parts");
  await original.click();
  await expect(page).toHaveURL(destination.href);
});

test("The Parts preview fits narrow screens and respects Simple Mode", async ({
  request,
  context,
  baseURL,
  page,
}, info) => {
  await setup({ request, context, baseURL }, true);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/items.html");
  const preview = field(page, "Part preview");
  await button(page, "Open preview").click();
  await expect(preview).toBeVisible();
  await expect(preview).not.toContainText(
    /owner|on hand|available|stock|inventory/i,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await expect(page.locator("#items-list [data-catalog-id]")).toHaveCount(3);
  await expect(page.getByRole("combobox", { name: /owner/i })).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("parts-phone.png"),
    fullPage: true,
  });
  await button(preview, "Close preview").click();
  await expect(button(page, "Open preview")).toBeVisible();
});
