import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });

test("Manufacturing keeps tabs below its header, adds operations by dropdown and remembers columns by panel width", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  const save = async (path, expectedRevision, data) => {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const created = await save("", null, { name: "Machine shop" });
  const part = await save("/items", created.revision, {
    details: { name: "Spindle plate", fields: { supply: "made" } },
  });
  const size = (width) => page.setViewportSize({ width, height: 930 });
  const view = page.locator('[data-section="manufacturing"]');
  const summary = view.locator(":scope > summary");
  const add = button(view, "Add operation");
  const display = button(view, "Display settings");
  const matrix = view.getByRole("table", {
    name: "Operation columns by available width",
  });
  const visible = () =>
    expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBe(0);

  await size(1920);
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  await summary.click();
  await expect(summary).not.toContainText("Operations");
  await expect(view.locator(".mfg-toolbar")).toContainText("Operations");
  expect((await add.boundingBox()).y).toBeGreaterThan(
    (await summary.boundingBox()).y,
  );
  await add.click();
  const list = view.locator(".mfg-choices");
  await expect(add).toHaveAttribute("aria-expanded", "true");
  const one = await button(list, "Order material").boundingBox(),
    two = await button(list, "Saw").boundingBox();
  expect(one.x).toBe(two.x);
  expect(two.y).toBeGreaterThan(one.y);
  await button(view, "Operations").click();
  await expect(list).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 320 });
  await add.click();
  await view.getByLabel("Operation name").press("ArrowUp");
  await expect(list.getByRole("button").last()).toBeFocused();
  await expect(list.getByRole("button").last()).toBeInViewport();
  await visible();
  await page.screenshot({ path: info.outputPath("short-dropdown.png") });
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await page.emulateMedia({ colorScheme: "light" });
  await size(1920);
  await add.click();
  await view.getByLabel("Operation name").fill("mil");
  await view.getByLabel("Operation name").press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(add).toHaveAttribute("aria-expanded", "false");
  const row = view.locator("[data-mfg-operation]");
  await expect(row.locator(".mfg-type")).toHaveText("Mill");
  const setup = row.getByLabel("Setup time", { exact: true });
  const labor = row.getByLabel("Labor time", { exact: true });
  const vendor = row.getByLabel("Vendor name", { exact: true });
  const reveal = button(row, "Details for Mill");
  await setup.fill("14");
  await setup.blur();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await display.click();
  await expect(matrix).toBeVisible();
  await expect(matrix.locator('input[type="checkbox"]')).toHaveCount(27);
  const desktop = matrix.getByLabel("Setup time on desktop");
  await desktop.uncheck();
  const saved = view.locator(".mfg-display [role=status]");
  await expect(saved).toHaveText("Saved");
  await expect(setup).toBeHidden();
  await expect(labor).toBeVisible();
  await visible();
  await button(view, "Done").click();
  await reveal.click();
  await expect(setup).toBeVisible();
  await expect(setup).toHaveValue("14");
  await reveal.click();

  await size(1050);
  await expect(labor).toBeHidden();
  await expect(vendor).toBeVisible();
  await visible();
  await size(390);
  await expect(vendor).toBeHidden();
  await expect(row.locator(".mfg-task")).toBeVisible();
  await display.click();
  await visible();
  await matrix.getByLabel("Vendor on phone").check();
  await expect(saved).toHaveText("Saved");
  await expect(vendor).toBeVisible();
  await view.screenshot({ path: info.outputPath("phone-column-settings.png") });
  await button(view, "Done").click();
  await page.reload();
  await summary.click();
  await expect(row.locator(".mfg-overview")).toContainText("Mill");
  await expect(vendor).toBeHidden();
  await button(view, "Show fields").click();
  await expect(vendor).toBeVisible();
  await expect(setup).toBeHidden();
  await reveal.click();
  await expect(setup).toHaveValue("14");
  await expect(setup).toBeVisible();
  await visible();
  await reveal.click();
  await size(1920);
  await expect(labor).toBeVisible();
  await expect(setup).toBeHidden();
  await button(page, "Done editing").click();
  await expect(add).toBeHidden();
  await display.click();
  await expect(desktop).not.toBeChecked();
  await button(view, "Restore defaults").click();
  await expect(saved).toHaveText("Saved");
  await expect(desktop).toBeChecked();
  await expect(setup).toBeHidden();
  await expect(row.locator(".mfg-measures .mfg-value").first()).toHaveText(
    "14",
  );
  await expect(row.locator(".mfg-measures .mfg-value").first()).toBeVisible();
});
