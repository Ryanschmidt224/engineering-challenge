import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });

test("Manufacturing keeps a reusable setup and an inline operation editor with website display preferences", async ({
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
  const sheet = view.getByRole("region", { name: "Manufacturing setup" });
  const chain = sheet.locator(".mfg-chain-row .mfg-reveal");
  const editor = sheet.locator(".mfg-sheet");
  const close = button(sheet, "Close");
  const setup = sheet.getByLabel("Setup time", { exact: true });
  const source = sheet.getByRole("radio", { name: "In house" });
  const reveal = view.getByRole("button", { name: /^Operation \d+, Mill$/ });
  const rows = view.locator(".mfg-operation");
  const saved = () =>
    expect(view.locator(".mfg-content")).toHaveAttribute("aria-busy", "false");
  const visible = () =>
    expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0);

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
  await expect(summary).not.toContainText("Manufacturing setup");
  for (const name of ["Display settings", "Show fields", "Batches"])
    await expect(button(view, name)).toBeHidden();
  await expect(view.locator(".mfg-toolbar")).toContainText(
    "Manufacturing setup",
  );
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
  await button(view, "Manufacturing setup").click();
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
  await expect(editor).toBeVisible();
  await expect(view.getByRole("dialog")).toHaveCount(0);
  await expect(sheet.locator(".mfg-type")).toHaveText("Mill");
  await expect(button(sheet, "Start batch from template")).toBeHidden();
  await expect(button(sheet, "Purchase order")).toHaveCount(0);
  await button(sheet, "Time & cost").click();
  await setup.fill("14");
  await setup.blur();
  await saved();
  await close.click();

  await expect(add).toHaveAttribute("aria-expanded", "false");
  await add.click();
  await button(list, "Inspect").click();
  await saved();
  await close.click();
  await expect(rows).toHaveCount(2);
  await expect(view.locator(".mfg-head > span")).toHaveText([
    "Operation",
    "Source / vendor",
  ]);
  await expect(rows.first()).not.toHaveAttribute("aria-current", "step");
  await expect(rows.locator(".mfg-owner,.mfg-state")).toHaveCount(0);
  await expect(rows.locator(".wo-source")).toHaveText(["In house", "In house"]);
  await expect(button(view, "Create work order from part")).toBeVisible();
  await expect(
    view.locator(".mfg-type:visible, .mfg-measures:visible, .route-po:visible"),
  ).toHaveCount(0);
  await view.screenshot({ path: info.outputPath("operations.png") });

  // A change saved in Website Settings affects General, never the overview.
  const url = "/api/project-engine/settings";
  const prefs = await (await context.request.get(url)).json();
  expect(prefs.manufacturingBatches).toBe(false);
  prefs.manufacturingDisplay = {
    desktop: ["source", "assignee", "task", "labor"],
    tablet: ["source", "assignee", "task"],
    phone: ["assignee", "task"],
  };
  const update = await context.request.patch(url, {
    headers: { origin },
    data: { expectedRevision: prefs.revision, value: prefs },
  });
  expect(update.ok(), await update.text()).toBe(true);
  await page.reload();
  await summary.click();
  await reveal.click();
  await expect(source).toBeVisible();
  await expect(setup).toBeHidden();
  await expect(rows.locator(".mfg-state")).toHaveCount(0);
  await expect(chain).toHaveCount(2);
  const inline = async (index) => {
    await expect(chain.nth(index)).toHaveAttribute("aria-expanded", "true");
    await expect(rows.nth(index).locator(".mfg-sheet")).toBeVisible();
    const header = await chain.nth(index).boundingBox();
    const body = await editor.boundingBox();
    expect(body.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(body.width).toBeGreaterThan(0.9 * header.width);
  };
  await inline(0);
  const more = sheet.locator("summary").filter({ hasText: "More fields" });
  await expect(more).toBeHidden();
  await expect(setup).toHaveCount(0);
  await expect(sheet.getByLabel("Labor time", { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel("Vendor name", { exact: true })).toHaveCount(0);
  await button(sheet, "Time & cost").click();
  await expect(setup).toHaveValue("14");
  await expect(setup).toBeVisible();
  await inline(0);
  await chain.last().click();
  await expect(sheet.locator(".mfg-type")).toHaveText("Inspect");
  await expect(reveal).toHaveAttribute("aria-expanded", "false");
  await inline(1);
  await expect(rows.locator(".mfg-state")).toHaveCount(0);
  await expect(chain).toHaveCount(2);
  await sheet.screenshot({ path: info.outputPath("operation-switch.png") });
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(chain.last()).toHaveAttribute("aria-expanded", "false");
  await expect(rows.first()).not.toHaveAttribute("aria-current", "step");

  for (const width of [1050, 390, 320]) {
    await size(width);
    await visible();
    await reveal.click();
    await inline(0);
    await expect(close).toBeVisible();
    await expect(chain.last()).toBeVisible();
    await expect(sheet.locator(".mfg-task")).toHaveCount(0);
    await expect
      .poll(() => sheet.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    if (width <= 390) {
      await expect(source).toBeHidden();
      await more.click();
      await expect(source).toBeVisible();
    }
    await visible();
    await reveal.click();
    await expect(editor).toBeHidden();
    await expect(reveal).toHaveAttribute("aria-expanded", "false");
  }
  await size(1920);
  await button(page, "Done editing").click();
  await expect(add).toBeHidden();
  await reveal.click();
  await expect(button(sheet, "Complete")).toBeHidden();
  await expect(button(sheet, "Edit to update")).toBeVisible();
  await button(sheet, "Time & cost").click();
  await expect(setup).toBeHidden();
  await expect(sheet.locator(".mfg-measures .mfg-value").first()).toHaveText(
    "14",
  );
  await expect(sheet.locator(".mfg-measures .mfg-value").first()).toBeVisible();
});
