import { test, expect } from "@playwright/test";
test("instructions collapse and development promotion requires an editable reviewed save", async ({
  page,
}) => {
  await page.goto("/__test__/instruction-lab");
  const pane = page.getByRole("region", {
      name: "Instruction steps (scrollable)",
      exact: true,
    }),
    work = page.locator('[data-section="work-instructions"]');
  await expect(pane).toBeVisible();
  await expect(pane.locator(".lab-section-title")).toHaveCount(0);
  await work.getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect(pane.locator("[data-lab-step][open]")).toHaveCount(0);
  await work
    .getByRole("button", { name: "01 Prepare the trigger board", exact: true })
    .click();
  await expect(pane.locator("[data-lab-step][open]")).toHaveCount(1);
  const logs = page.locator('[data-section="development-log"]');
  await logs
    .getByRole("button", { name: "Update work instructions", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Update work instructions",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(pane.locator("[data-lab-step]")).toHaveCount(6);
  await logs
    .getByRole("button", { name: "Update work instructions", exact: true })
    .first()
    .click();
  await dialog
    .getByLabel("Step title", { exact: true })
    .fill("Verify loaded output");
  await dialog
    .getByLabel("Instruction draft — review before saving", { exact: true })
    .fill("Verify output is 12 V ±0.2 V with the intended load.");
  await dialog
    .getByRole("button", { name: "Save reviewed instruction", exact: true })
    .click();
  await expect(pane.locator("[data-lab-step]")).toHaveCount(7);
  await expect(
    logs.getByText("Check voltage drift under load", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    pane.getByText("Verify loaded output", { exact: true }),
  ).toBeVisible();
});
test("pointer drag scrolls only its pane and moves a step beyond the initial viewport", async ({
  page,
}) => {
  await page.goto("/__test__/instruction-lab");
  const pane = page.getByRole("region", {
    name: "Instruction steps (scrollable)",
    exact: true,
  });
  await pane.scrollIntoViewIfNeeded();
  const steps = pane.locator("[data-lab-step]"),
    first = steps.first(),
    id = await first.getAttribute("data-lab-step");
  const grip = first.locator(":scope > summary .lab-grip");
  const source = await grip.boundingBox(),
    box = await pane.boundingBox(),
    pageTop = await page.evaluate(() => scrollY);
  await page.mouse.move(source.x + 10, source.y + 10);
  await page.mouse.down();
  await page.mouse.move(source.x + 15, source.y + 20);
  await page.mouse.move(box.x + 80, box.y + box.height - 8, { steps: 20 });
  await expect
    .poll(() => pane.evaluate((e) => e.scrollTop))
    .toBeGreaterThan(200);
  expect(Math.abs((await page.evaluate(() => scrollY)) - pageTop)).toBeLessThan(
    2,
  );
  await page.mouse.up();
  await expect
    .poll(() => steps.first().getAttribute("data-lab-step"))
    .not.toBe(id);
});
test("development entry, prototype filter and one-level nested entry survive reload at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/__test__/instruction-lab");
  const log = page.locator('[data-section="development-log"]');
  await log
    .getByRole("button", { name: "Add development entry", exact: true })
    .click();
  let form = page.getByRole("dialog", {
    name: "Add development entry",
    exact: true,
  });
  await form.getByLabel("Entry title", { exact: true }).fill("Enclosure trial");
  await form
    .getByLabel("Prototype / attempt (optional)", { exact: true })
    .fill("Prototype 3");
  await form
    .getByLabel("What are we trying, and why?", { exact: true })
    .fill("Check connector clearance.");
  await form
    .getByRole("button", { name: "Save development entry", exact: true })
    .click();
  await log
    .getByLabel("Filter development by prototype", { exact: true })
    .selectOption("Prototype 3");
  await expect(log.locator("[data-lab-log]")).toHaveCount(1);
  const pane = page.getByRole("region", {
      name: "Instruction steps (scrollable)",
      exact: true,
    }),
    step = pane.locator("[data-lab-step]").first();
  await step
    .getByRole("button", { name: "Actions for Inspect the board", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Add nested entry", exact: true })
    .click();
  form = page.getByRole("dialog", { name: "Add entry", exact: true });
  await expect(form.getByLabel("Parent entry", { exact: true })).toHaveCount(0);
  await form
    .getByLabel("Title", { exact: true })
    .fill("Confirm terminal condition");
  await form
    .getByLabel("Details / acceptance check", { exact: true })
    .fill("No damaged terminals.");
  await form.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(
    step
      .locator(".lab-nested")
      .filter({ hasText: "Confirm terminal condition" }),
  ).toContainText("Confirm terminal condition");
  await page.reload();
  await expect(
    step
      .locator(".lab-nested")
      .filter({ hasText: "Confirm terminal condition" }),
  ).toContainText("Confirm terminal condition");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("nested entry drag scrolls to another step and retains the child", async ({
  page,
}) => {
  await page.goto("/__test__/instruction-lab");
  const pane = page.getByRole("region", {
      name: "Instruction steps (scrollable)",
      exact: true,
    }),
    first = pane.locator("[data-lab-step]").first(),
    stepId = await first.getAttribute("data-lab-step");
  await first
    .getByRole("button", { name: "Actions for Inspect the board", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Add nested entry", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Add entry", exact: true });
  await dialog
    .getByLabel("Title", { exact: true })
    .fill("Nested inspection detail");
  await dialog
    .getByLabel("Details / acceptance check", { exact: true })
    .fill("Check terminals before assembly.");
  await dialog.getByRole("button", { name: "Save entry", exact: true }).click();
  await pane.scrollIntoViewIfNeeded();
  const parent = first.locator("[data-lab-entry]").first(),
    id = await parent.getAttribute("data-lab-entry"),
    grip = await parent.locator(":scope > summary .lab-grip").boundingBox(),
    box = await pane.boundingBox(),
    pageTop = await page.evaluate(() => scrollY);
  await page.mouse.move(grip.x + 10, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(grip.x + 18, grip.y + 20);
  await page.mouse.move(box.x + 90, box.y + box.height - 8, { steps: 20 });
  await expect
    .poll(() => pane.evaluate((e) => e.scrollTop))
    .toBeGreaterThan(250);
  expect(Math.abs((await page.evaluate(() => scrollY)) - pageTop)).toBeLessThan(
    2,
  );
  await page.mouse.up();
  const moved = pane.locator('[data-lab-entry="' + id + '"]');
  await expect
    .poll(() =>
      moved.evaluate((e) => e.closest("[data-lab-step]").dataset.labStep),
    )
    .not.toBe(stepId);
  await expect(moved.locator(".lab-nested")).toContainText(
    "Nested inspection detail",
  );
});

test("plain checklist works in View mode, remembers checks and can reset without editing instructions", async ({
  page,
}) => {
  await page.goto("/__test__/instruction-lab");
  await page.getByRole("button", { name: "Checklist", exact: true }).click();
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  const work = page.locator('[data-section="work-instructions"]');
  await expect(work.locator(".lab-list")).toBeHidden();
  await expect(work.locator(".lab-checklist-progress")).toHaveText(
    "0 / 8 complete",
  );
  await work
    .getByRole("checkbox", {
      name: "Complete step: Prepare the trigger board",
      exact: true,
    })
    .check();
  await expect(work.locator(".lab-checklist-progress")).toHaveText(
    "1 / 8 complete",
  );
  await page.reload();
  await expect(
    work.getByRole("checkbox", {
      name: "Complete entry: Inspect the board",
      exact: true,
    }),
  ).toBeChecked();
  await work.getByRole("button", { name: "Clear checks", exact: true }).click();
  await expect(work.locator(".lab-checklist-progress")).toHaveText(
    "0 / 8 complete",
  );
  await work.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(work.locator("[data-lab-step]")).toHaveCount(6);
});

test("Detailed shows working navigation and creates a step and entry directly from View mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/__test__/instruction-lab");
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await page.getByRole("button", { name: "Checklist", exact: true }).click();
  const work = page.locator('[data-section="work-instructions"]');
  await expect(
    work.getByRole("navigation", { name: "Instruction list", exact: true }),
  ).toBeHidden();
  await expect(
    work.getByRole("button", { name: "Add step", exact: true }),
  ).toHaveCount(0);
  await work.getByRole("button", { name: "Detailed", exact: true }).click();
  const nav = work.getByRole("navigation", {
      name: "Instruction list",
      exact: true,
    }),
    pane = work.getByRole("region", {
      name: "Instruction steps (scrollable)",
      exact: true,
    });
  await expect(nav).toBeVisible();
  const n = await nav.boundingBox(),
    p = await pane.boundingBox();
  expect(n.x + n.width).toBeLessThan(p.x + 1);
  const last = nav.getByRole("button").last();
  await last.scrollIntoViewIfNeeded();
  const top = await page.evaluate(() => scrollY);
  await last.click();
  await expect.poll(() => pane.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(Math.abs((await page.evaluate(() => scrollY)) - top)).toBeLessThan(2);
  await work.getByRole("button", { name: "Add step", exact: true }).click();
  let editor = page.getByRole("dialog", { name: "Add step", exact: true });
  await editor
    .getByLabel("Step title", { exact: true })
    .fill("Choose connector");
  await editor.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(
    nav.getByRole("button", { name: "07 Choose connector", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  const newStep = pane
    .locator("[data-lab-step]")
    .filter({
      has: page.getByRole("heading", { name: "Choose connector", exact: true }),
    });
  await expect(
    newStep.getByRole("button", { name: "Add entry", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await newStep.getByRole("button", { name: "Add entry", exact: true }).click();
  editor = page.getByRole("dialog", { name: "Add entry", exact: true });
  await editor
    .getByLabel("Title", { exact: true })
    .fill("Inspect connector seating");
  await editor
    .getByLabel("Details / acceptance check", { exact: true })
    .fill("Seat the connector fully.");
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(newStep).toContainText("Inspect connector seating");
  await page.reload();
  await expect(pane).toContainText("Inspect connector seating");
  await work.getByRole("button", { name: "Checklist", exact: true }).click();
  await expect(nav).toBeHidden();
  await expect(
    work.getByRole("checkbox", {
      name: "Complete entry: Inspect connector seating",
      exact: true,
    }),
  ).toBeVisible();
});
