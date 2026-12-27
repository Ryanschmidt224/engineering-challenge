import { seedBrowserBuild } from "./helpers/legacy-build.mjs";
import { test, expect } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const workbook = (section) =>
  section.getByRole("region", { name: "Manufacturing setup" });
const saved = (section) =>
  expect(section.locator(".mfg-content")).toHaveAttribute("aria-busy", "false");
async function closeBook(section) {
  await saved(section);
  await button(workbook(section), "Done").click();
  await expect(workbook(section).locator(".mfg-sheet")).toBeHidden();
}
let origin;
test.beforeEach(async ({ baseURL }) => {
  origin = new URL(baseURL).origin;
});
async function setup(page, context, request) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const id = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + id;
  const write = async (path, expectedRevision, data) => {
    const result = await context.request.post(base + path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const project = await write("", null, { name: "Shop operations" });
  const made = await write("/items", project.revision, {
    details: { name: "Slip ring housing", fields: { supply: "made" } },
  });
  const purchased = await write("/items", made.revision, {
    details: { name: "Stock bearing", fields: { supply: "purchased" } },
  });
  // Preserve the one-off build workflow for projects saved before work orders.
  async function singleBuild(...titles) {
    await seedBrowserBuild(
      context.request,
      origin,
      id,
      made.itemId,
      titles.map((title) => ({
        id: crypto.randomUUID(),
        title,
        source: "in-house",
        details: [],
      })),
    );
  }
  const show = (part) =>
    page.goto(
      "/project.html?" +
        new URLSearchParams({
          project: id,
          item: part.itemId,
          occurrence: part.occurrenceId,
        }),
    );
  const plan = async () =>
    (await (await context.request.get(base + "/state")).json()).items.find(
      (item) => item.id === made.itemId,
    ).fields.manufacturing;
  return { show, made, purchased, plan, base, id, singleBuild };
}
const pick = (view, name) =>
  view
    .locator(".mfg-choices")
    .getByRole("button", { name, exact: true })
    .click();
async function addName(page, row, name, vendor = false) {
  const control = row.getByRole("combobox", {
    name: vendor ? "Vendor name" : "Assigned to",
    exact: true,
  });
  if (vendor) {
    await row.getByRole("radio", { name: "OSV", exact: true }).check();
    await control.fill(name);
  } else await button(row, "Show all choices").click();
  await row
    .getByRole("option", {
      name: vendor ? "Save as vendor…" : "Enter new name…",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("group", { name: "Enter new name" });
  await dialog.getByLabel(vendor ? "Vendor name" : "Person name").fill(name);
  await dialog
    .getByRole("button", { name: vendor ? "Save vendor" : "Save and assign" })
    .click();
  await expect(dialog).toBeHidden();
  await expect(control).toHaveValue(name);
}
test("manufacturing rows route in-house work, reuse instructions, accept photos, reorder and record actual time", async ({
  page,
  context,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1080 });
  const f = await setup(page, context, request);
  await f.singleBuild("Mill", "Heat treat");
  await f.show(f.purchased);
  await expect(page.locator(".project-part-title")).toHaveText("Stock bearing");
  const view = page.locator('[data-section="manufacturing"]');
  await expect(view).toHaveCount(0);
  await f.show(f.made);
  await view.locator(":scope > summary").click();
  await expect(button(view, "Add operation")).toBeHidden();
  const rows = view.locator(".mfg-operation[data-mfg-operation]");
  const fill = async (scope, label, value) => {
    const input = scope.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.blur();
  };
  const mill = workbook(view);
  await button(view, "Operation 1, Mill").click();
  await addName(page, mill, "Ryan");
  await expect(mill.locator(".mfg-task")).toHaveText("Ready");
  await expect(mill.locator(".mfg-task")).toHaveAttribute(
    "href",
    "/tasks.html?project=" + f.id + "&item=" + f.made.itemId,
  );
  await button(mill, "Time & cost").click();
  await fill(mill, "Setup time", "69");
  await fill(mill, "Machine time", "33");
  await fill(mill, "Labor time", "212");
  await expect(mill.getByLabel("Labor time", { exact: true })).toHaveCSS(
    "appearance",
    "textfield",
  );
  await expect(mill.getByLabel("Cost / part", { exact: true })).toHaveCount(0);
  await button(mill, "General").click();
  const more = (scope) =>
    scope.getByRole("button", { name: "Add detail", exact: true }).last();
  const choose = async (scope, kind) => {
    await more(scope).click();
    await scope
      .getByLabel("Add to operation", { exact: true })
      .selectOption(kind);
  };
  const done = (scope) => button(scope.locator("form"), "Done");
  await more(mill).click();
  await expect(
    mill.getByLabel("Add to operation").locator("option"),
  ).toHaveText([
    "Choose…",
    "Fixture",
    "Tool",
    "Linked Document",
    "Note",
    "Photo",
    "Manufacturing Instructions",
  ]);
  await mill.getByLabel("Add to operation").selectOption("document");
  await fill(mill, "Linked Document", "https://example.test/mill-setup.pdf");
  await done(mill).click();
  await expect(
    mill.getByRole("link", { name: "https://example.test/mill-setup.pdf" }),
  ).toHaveAttribute("href", "https://example.test/mill-setup.pdf");
  await choose(mill, "fixture");
  await fill(mill, "Fixture", "Housing soft jaws");
  await expect(more(mill)).toBeVisible();
  await done(mill).click();
  await expect(more(mill)).toBeFocused();
  await choose(mill, "fixture");
  await fill(mill, "Fixture", "Vise stop");
  // The next Add saves the completed fixture and opens the next entry.
  await more(mill).click();
  await mill
    .getByLabel("Add to operation", { exact: true })
    .selectOption("note");
  await fill(mill, "Note", "Deburr after machining.");
  await done(mill).click();
  await mill.getByRole("button", { name: "Edit note", exact: true }).click();
  await expect(mill.getByLabel("Note", { exact: true })).toHaveValue(
    "Deburr after machining.",
  );
  await fill(mill, "Note", "Deburr and inspect after machining.");
  await done(mill).click();
  await expect(mill).toContainText("Deburr and inspect after machining.");
  const photo = {
    name: "setup.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=",
      "base64",
    ),
  };
  await choose(mill, "instructions");
  await mill.getByLabel("Instruction template").selectOption("cnc");
  await expect(mill.getByLabel("Template name")).toHaveValue("CNC mill setup");
  await expect(mill.getByLabel("Instructions", { exact: true })).toHaveValue(
    /Workholding/,
  );
  await mill
    .getByLabel("Import setup photos")
    .setInputFiles([photo, { ...photo, name: "datum.png" }]);
  await done(mill).click();
  await expect(mill.getByRole("img", { name: "Setup photo 1" })).toBeVisible();
  await expect(mill.getByRole("img", { name: "Setup photo 2" })).toBeVisible();
  await choose(mill, "photo");
  await mill
    .getByLabel("Operation photo", { exact: true })
    .setInputFiles(photo);
  await done(mill).click();
  await expect(
    mill.getByRole("img", { name: "Mill operation photo" }),
  ).toBeVisible();
  await closeBook(view);
  await expect(
    rows.first().getByRole("checkbox", { name: "Mill complete" }),
  ).not.toBeChecked();
  expect((await f.plan()).operations[0].details).toHaveLength(6);
  await expect(rows.first().locator(".mfg-entry")).toHaveCount(0);

  const outside = workbook(view);
  await button(view, "Operation 2, Heat treat").click();
  const buyer = outside.getByRole("combobox", {
    name: "Assigned to",
    exact: true,
  });
  await buyer.fill("R");
  await expect(
    outside.getByRole("option", { name: "Ryan", exact: true }),
  ).toBeVisible();
  await buyer.press("ArrowDown");
  await buyer.press("Enter");
  await expect(buyer).toHaveValue("Ryan");
  await outside.getByRole("radio", { name: "OSV" }).check();
  await outside.getByLabel("Vendor name", { exact: true }).fill("R");
  await expect(
    outside.getByRole("option", { name: "Ryan", exact: true }),
  ).toHaveCount(0);
  await addName(page, outside, "Phx heat treat", true);
  await expect(buyer).toHaveValue("Ryan");
  await expect(outside.locator(".mfg-task")).toHaveText("Upcoming");
  await expect
    .poll(async () => (await f.plan())?.operations[1]?.vendor)
    .toBe("Phx heat treat");
  const { people, vendors } = await (
    await context.request.get("/api/team")
  ).json();
  const person = people.find((entry) => entry.name === "Ryan");
  const vendor = vendors.find((entry) => entry.name === "Phx heat treat");
  expect((await f.plan()).operations[1]).toMatchObject({
    vendor: vendor.name,
    vendorId: vendor.id,
    assignee: person.name,
    assigneeId: person.id,
  });
  await expect(outside.getByLabel("Setup time", { exact: true })).toHaveCount(
    0,
  );
  await button(outside, "Time & cost").click();
  await fill(outside, "Cost / part", "0");
  await expect(outside.getByLabel("Cost / batch", { exact: true })).toHaveCount(
    0,
  );
  await fill(outside, "Cost / part", "");
  await outside.getByRole("button", { name: "Per batch" }).click();
  await fill(outside, "Cost / batch", "200");
  await button(outside, "General").click();
  await choose(outside, "instructions");
  await outside
    .getByLabel("Instruction template", { exact: true })
    .selectOption({ label: "CNC mill setup" });
  await done(outside).click();
  await expect(outside).toContainText("Workholding: fixture or vise");
  await button(outside, "Time & cost").click();
  const estimate = button(outside, "Cost estimate");
  if ((await estimate.getAttribute("aria-expanded")) === "false")
    await estimate.click();
  await fill(view, "Estimate quantity", "4");
  await expect(view).toContainText("$50.00 (outside cost only)");
  await expect(view).toContainText("15 h 17 min labor");
  await closeBook(view);
  const handle = rows
    .first()
    .getByRole("button", { name: /^Operation \d+, Mill$/ });
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await rows.last().locator(".mfg-reveal").boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height - 3, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(view.locator(".mfg-chooser")).toHaveCount(0);
  await expect(rows.first().locator(".mfg-reveal")).toContainText("Heat treat");
  await expect
    .poll(async () => (await f.plan())?.operations.map((row) => row.title))
    .toEqual(["Heat treat", "Mill"]);
  await expect(rows.first()).toHaveAttribute("aria-current", "step");
  await expect(rows.last()).not.toHaveAttribute("aria-current", "step");
  await view.screenshot({
    path: testInfo.outputPath("manufacturing-operations.png"),
  });

  await view
    .getByRole("button", { name: "Production records", exact: true })
    .click();
  await view
    .getByRole("button", { name: "Add production record", exact: true })
    .click();
  await fill(view, "Good parts", "4");
  await fill(view, "Mill actual labor minutes", "920");
  await fill(view, "Build notes", "Four accepted.");
  await view
    .getByRole("button", { name: "Save production record", exact: true })
    .click();
  await expect
    .poll(async () => (await f.plan())?.builds[0]?.entries[0].minutes)
    .toBe(920);
  await view.getByRole("button", { name: "Operations", exact: true }).click();
  for (const width of [1440, 1270, 1200, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(rows.first().locator(".mfg-state")).toBeVisible();
    await expect(rows.last().locator(".mfg-owner")).toHaveText("Ryan");
    await expect(rows.last().locator(".mfg-owner")).toBeVisible();
    await expect(rows.first().locator(".mfg-reveal")).toContainText(
      "Heat treat",
    );
    await expect(rows.locator(".mfg-measure")).toHaveCount(0);
  }
  await page.reload();
  await view.locator(":scope > summary").click();
  await expect(rows.first().locator(".mfg-owner")).toHaveText("Ryan");
  await view
    .getByRole("button", { name: /^Operation \d+, Heat treat$/ })
    .click();
  await button(outside, "General").click();
  await expect(outside.getByLabel("Assigned to", { exact: true })).toHaveValue(
    "Ryan",
  );
  await outside.locator("summary").filter({ hasText: "More fields" }).click();
  await expect(outside.getByLabel("Vendor name", { exact: true })).toHaveValue(
    "Phx heat treat",
  );
  await expect(outside.getByLabel("Cost / batch", { exact: true })).toHaveCount(
    0,
  );
  await button(outside, "Time & cost").click();
  await expect(
    outside.getByLabel("Cost / batch", { exact: true }),
  ).toBeVisible();
  await expect(outside.getByLabel("Cost / batch", { exact: true })).toHaveValue(
    "200",
  );
  await outside.screenshot({
    path: testInfo.outputPath("manufacturing-phone.png"),
  });
  await closeBook(view);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await expect(
    view.getByRole("button", { name: "Add operation", exact: true }),
  ).toBeHidden();
  await view
    .getByRole("button", { name: "Production records", exact: true })
    .click();
  await expect(view).toContainText("4 good · 15 h 20 min actual labor");
});

test("manufacturing retries a lost save without duplicating an operation", async ({
  page,
  context,
  request,
}) => {
  const f = await setup(page, context, request);
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  await view.locator(":scope > summary").click();
  let interrupted = false;
  await page.route("**" + f.base + "/items/*/manufacturing", async (route) => {
    if (interrupted) return route.continue();
    interrupted = true;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("failed");
  });
  await view
    .getByRole("button", { name: "Add operation", exact: true })
    .click();
  await pick(view, "Turn");
  await expect(view).toContainText("Save unconfirmed");
  await button(view.locator(".mfg-save-status"), "Retry").click();
  await saved(view);
  await expect(button(view.locator(".mfg-save-status"), "Retry")).toBeHidden();
  expect((await f.plan()).operations).toHaveLength(1);
});

test("four mill setups retain independent entries and reopen after reload", async ({
  page,
  context,
  request,
}, testInfo) => {
  const f = await setup(page, context, request);
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  await view.locator(":scope > summary").click();
  await view
    .getByRole("button", { name: "Add operation", exact: true })
    .click();
  await pick(view, "Mill");
  const sheet = workbook(view);
  const operation = view.getByRole("button", { name: /^Operation \d+, Mill$/ });
  const names = [
    "First side",
    "Flip and finish",
    "Side holes",
    "Final machining",
  ];
  for (const [index, name] of names.entries()) {
    await button(sheet, "Add setup").click();
    const control = sheet.getByLabel("Setup " + (index + 1) + " name");
    await expect(control).toBeFocused();
    await control.fill(name);
    await control.blur();
    await button(sheet, "Add detail").click();
    await sheet.getByLabel("Add to operation").selectOption("note");
    await sheet.getByLabel("Note", { exact: true }).fill("Notes for " + name);
    await button(sheet.locator("form"), "Done").click();
    await expect(
      sheet.getByText("Notes for " + name, { exact: true }),
    ).toBeVisible();
  }
  await button(sheet, "General").click();
  await expect(button(sheet, "Add setup")).toBeEnabled();
  await expect
    .poll(async () =>
      (await f.plan())?.operations[0]?.setups?.map(
        (setup) => setup.details[0]?.value,
      ),
    )
    .toEqual(names.map((name) => "Notes for " + name));

  await page.reload();
  await view.locator(":scope > summary").click();
  await operation.click();
  await expect(sheet.getByLabel("Setup 1 name")).toHaveValue(names[0]);
  await expect(
    sheet.getByRole("button", { name: /^Setup [1-4]$/ }),
  ).toHaveCount(4);
  await button(sheet, "Setup 3").click();
  await expect(sheet.getByLabel("Setup 3 name")).toHaveValue(names[2]);
  await expect(
    sheet.getByText("Notes for Side holes", { exact: true }),
  ).toBeVisible();
  await expect(
    sheet.getByText("Notes for First side", { exact: true }),
  ).toBeHidden();
  await closeBook(view);
  await button(page, "Done editing").click();
  await operation.click();
  await button(sheet, "Setup 3").click();
  await expect(button(sheet, "Remove note")).toBeHidden();
  await sheet.screenshot({
    path: testInfo.outputPath("manufacturing-view.png"),
  });
  await button(sheet, "Edit to update").click();
  await button(sheet, "Remove note").click();
  await expect(
    sheet.getByText("Notes for Side holes", { exact: true }),
  ).toBeHidden();
  await expect
    .poll(async () => (await f.plan()).operations[0].setups[2].details)
    .toEqual([]);
});

test("typed suggestions preserve assignments and follow renames and confirmed transfers", async ({
  page,
  context,
  request,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const f = await setup(page, context, request);
  await f.singleBuild("Inspect");
  const directory = async () => (await context.request.get("/api/team")).json();
  const change = async (action, data) => {
    const result = await context.request.post("/api/team", {
      headers: { origin },
      data: {
        action,
        kind: "people",
        expectedRevision: (await directory()).revision,
        ...data,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const { addedId: id } = await change("add", { name: "Reese" });
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  await view.locator(":scope > summary").click();
  await button(view, "Operation 1, Inspect").click();
  const input = view.getByRole("combobox", { name: "Assigned to" });
  const status = view.locator(".mfg-task");
  await expect(status).toHaveText("Needs assignee");
  await input.fill("r");
  await view.getByRole("option", { name: "Reese", exact: true }).click();
  await expect
    .poll(async () => (await f.plan()).operations[0].assigneeId)
    .toBe(id);
  await input.fill("Ry");
  await input.blur();
  await expect(input).toHaveValue("Reese");
  await input.fill("New person");
  await input.press("Escape");
  await expect(input).toHaveValue("Reese");
  await input.fill("New person");
  await view.getByRole("option", { name: "Enter new name…" }).click();
  const dialog = page.getByRole("group", { name: "Enter new name" });
  await expect(dialog.getByLabel("Person name")).toHaveValue("New person");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Reese");
  expect((await directory()).people.map((entry) => entry.name)).not.toContain(
    "New person",
  );
  // A new search can begin immediately after the inline editor closes.
  await input.fill("New person");
  await view.getByRole("option", { name: "Enter new name…" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).evaluate((cancel) => {
    cancel.click();
    const input = document.querySelector('[aria-label="Assigned to"].mfg-name');
    input.focus();
    input.value = "R";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(dialog).toHaveCount(0);
  await expect(input).toHaveValue("R");
  expect(errors).toEqual([]);
  await change("rename", { id, name: "R. Smith" });
  await page.evaluate(() => window.dispatchEvent(new Event("bs-team-changed")));
  await expect(
    view.getByRole("option", { name: "R. Smith", exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue("R");
  await input.blur();
  await expect(input).toHaveValue("R. Smith");
  expect((await f.plan()).operations[0]).toMatchObject({
    assigneeId: id,
    assignee: "R. Smith",
  });
  const team = await directory();
  const recipient = team.people.find((p) => p.name === "Wyatt");
  const blocked = await context.request.post("/api/team", {
    headers: { origin },
    data: {
      action: "archive",
      kind: "people",
      id,
      expectedRevision: team.revision,
    },
  });
  expect(blocked.status()).toBe(409);
  expect((await f.plan()).operations[0].assigneeId).toBe(id);
  await change("archive", { id, transferTo: recipient.id });
  await page.evaluate(() => window.dispatchEvent(new Event("bs-team-changed")));
  await expect(input).toHaveValue(recipient.name);
  await expect(status).toHaveText("Ready");
  expect((await f.plan()).operations[0]).toMatchObject({
    assigneeId: recipient.id,
    assignee: recipient.name,
  });
  // Reopen the new project revision before editing the operation again.
  await page.reload();
  await view.locator(":scope > summary").click();
  await view.getByRole("button", { name: /^Operation \d+, Inspect$/ }).click();
  await button(workbook(view), "General").click();
  await expect(input).toHaveValue(recipient.name);
  await input.fill("R");
  await expect(
    view.getByRole("option", { name: "R. Smith", exact: true }),
  ).toHaveCount(0);
  await input.fill("");
  await input.blur();
  await expect
    .poll(async () => (await f.plan()).operations[0].assignee)
    .toBe("");
  expect((await f.plan()).operations[0]).not.toHaveProperty("assigneeId");
});

test("an outside operation keeps its legacy vendor separate and locks its route when ordered", async ({
  page,
  context,
  request,
}, testInfo) => {
  const f = await setup(page, context, request);
  const opId = crypto.randomUUID();
  await seedBrowserBuild(context.request, origin, f.id, f.made.itemId, [
    {
      id: opId,
      title: "Order material",
      source: "outside",
      vendor: "Phx heat treat",
      details: [],
    },
    {
      id: crypto.randomUUID(),
      title: "Inspect",
      source: "in-house",
      assignee: "Robin",
      details: [],
    },
  ]);
  await page.setViewportSize({ width: 1200, height: 900 });
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  const rows = view.locator(".mfg-operation[data-mfg-operation]");
  const op = workbook(view);
  const show = async () => {
    await view.locator(":scope > summary").click();
    await rows
      .first()
      .getByRole("button", { name: /^Operation \d+, Order material$/ })
      .click();
    await button(op, "General").click();
  };
  await show();
  await expect(rows.first().locator(".mfg-owner")).toHaveText("Unassigned");
  await expect(op.getByLabel("Vendor name", { exact: true })).toHaveValue(
    "Phx heat treat",
  );
  const buyer = op.getByLabel("Assigned to", { exact: true });
  await expect(buyer).toHaveValue("");
  await expect(op.locator(".mfg-task")).toHaveText("Needs assignee");
  await buyer.fill("R");
  await op.getByRole("option", { name: "Robin", exact: true }).click();
  const dialog = page.getByRole("group", { name: "Enter new name" });
  await expect(dialog.getByLabel("Person name")).toHaveValue("Robin");
  await dialog.getByRole("button", { name: "Save and assign" }).click();
  await expect
    .poll(async () => (await f.plan()).operations[0].assignee)
    .toBe("Robin");
  await expect(op.locator(".mfg-task")).toHaveText("Ready to order");
  await page.mouse.move(0, 0);
  await op.screenshot({
    path: testInfo.outputPath("manufacturing-medium.png"),
  });

  const taskAction = async (action) => {
    const { tasks } = await (await context.request.get("/api/tasks")).json();
    const task = tasks.find((row) => row.opId === opId);
    const response = await context.request.post("/api/tasks", {
      headers: { origin },
      data: {
        projectId: f.id,
        itemId: f.made.itemId,
        occurrenceId: f.made.occurrenceId,
        opId,
        action,
        operationId: crypto.randomUUID(),
        expectedRevision: task.revision,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    await page.reload();
    await show();
  };
  await taskAction("order");
  await expect(op.locator(".mfg-task")).toHaveText("Ordered");
  for (const name of ["Vendor name", "Assigned to"])
    await expect(op.getByLabel(name, { exact: true })).toBeDisabled();
  await expect(op.locator(".mfg-type")).toBeDisabled();
  await expect(op.getByRole("radio", { name: "In house" })).toBeDisabled();
  await closeBook(view);
  await rows.nth(1).locator(".mfg-reveal").press("Alt+ArrowUp");
  await expect(rows.first().locator(".mfg-reveal")).toContainText(
    "Order material",
  );
  await rows
    .first()
    .getByRole("button", { name: /^Operation \d+, Order material$/ })
    .click();
  await button(op, "General").click();
  await expect(op).toContainText("Undo progress before");
  await expect(button(op, "Delete operation")).toBeDisabled();
  await button(op, "Time & cost").click();
  const cost = op.getByLabel("Cost / part", { exact: true });
  await cost.fill("17");
  await cost.blur();
  await expect
    .poll(async () => (await f.plan()).operations[0].partCost)
    .toBe(17);
  expect((await f.plan()).operations[0].progress.stage).toBe("ordered");
  await taskAction("undo");
  await expect(buyer).toBeEnabled();
  await expect(op.locator(".mfg-task")).toHaveText("Ready to order");
  // The buyer stays with the work. A price belongs to the originating vendor.
  await addName(page, op, "Valley Heat Treat", true);
  await expect(buyer).toHaveValue("Robin");
  await button(op, "Time & cost").click();
  await expect(cost).toHaveValue("");
  await cost.fill("26");
  await cost.blur();
  await button(op, "General").click();
  await op.getByRole("radio", { name: "In house" }).check();
  await expect(op.getByLabel("Vendor name", { exact: true })).toHaveCount(0);
  await expect(cost).toHaveCount(0);
  await button(op, "Time & cost").click();
  await expect(op.getByLabel("Setup time", { exact: true })).toBeVisible();
  await button(op, "General").click();
  await op.getByRole("radio", { name: "OSV" }).check();
  await op.getByLabel("Vendor name", { exact: true }).fill("Valley");
  await op
    .getByRole("option", { name: "Valley Heat Treat", exact: true })
    .click();
  await button(op, "Time & cost").click();
  await expect(cost).toHaveValue("");
  await expect
    .poll(async () => (await f.plan()).operations[0].partCost)
    .toBe(null);
});

test("the part hands work from a machinist to a buyer and an inspector, with inline undo and no reload", async ({
  page,
  context,
  request,
}, testInfo) => {
  const f = await setup(page, context, request);
  await f.singleBuild("Mill", "Heat treat", "Inspect");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]'),
    rows = view.locator(".mfg-operation[data-mfg-operation]");
  await view.locator(":scope > summary").click();
  const sheet = workbook(view);
  const chain = sheet.locator(".mfg-chain-row .mfg-reveal");
  const state = rows.locator(".mfg-state input[type=checkbox]");
  async function checkProgress(done) {
    await expect(state).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect(state.nth(i)).toBeChecked({ checked: i < done });
      if (i >= done)
        await expect(state.nth(i)).toHaveCSS(
          "background-color",
          "rgb(255, 255, 255)",
        );
    }
    await expect(rows.nth(done)).toHaveAttribute("aria-current", "step");
    await expect(sheet.locator(".mfg-caption")).toContainText(
      done + " of 3 complete",
    );
  }
  const task = sheet.locator(".mfg-task");
  const finish = button(sheet, "Complete");
  const general = button(sheet, "General");
  for (const [i, title, person] of [
    [0, "Mill", "Ryan"],
    [1, "Heat treat", "Wes"],
    [2, "Inspect", "Wyatt"],
  ]) {
    await chain.nth(i).click();
    await sheet.getByLabel("Assigned to", { exact: true }).fill(person[0]);
    await sheet.getByRole("option", { name: person, exact: true }).click();
    if (i === 1) await addName(page, sheet, "Valley Heat Treat", true);
    await expect(sheet.getByLabel("Assigned to", { exact: true })).toHaveValue(
      person,
    );
    await closeBook(view);
    await expect(rows.nth(i).locator(".mfg-reveal")).toContainText(title);
    await expect(rows.nth(i).locator(".mfg-owner")).toHaveText(person);
  }
  const mill = rows.first(),
    outside = rows.nth(1),
    inspect = rows.last();
  await checkProgress(0);
  await expect(
    sheet.getByRole("checkbox", { name: "Heat treat complete" }),
  ).toBeDisabled();
  await expect(mill).toHaveAttribute("aria-current", "step");
  await mill.locator(".mfg-reveal").click();
  await checkProgress(0);
  await button(sheet, "Add instructions").click();
  await sheet
    .getByLabel("Manufacturing instructions", { exact: true })
    .fill("Machine both faces. Leave 0.010 in. for finish grinding.");
  await expect(finish).toBeDisabled();
  await button(sheet.locator("form"), "Done").click();
  await expect(sheet.locator(".mfg-next")).toContainText("Heat treat");
  await expect(sheet.locator(".mfg-next")).toContainText("Wes");
  await expect(finish).toBeEnabled();
  await page.mouse.move(0, 0);
  await sheet.screenshot({
    path: testInfo.outputPath("manufacturing-handoff.png"),
  });
  await mill.getByRole("checkbox", { name: "Mill complete" }).click();
  await checkProgress(1);
  await expect(outside).toHaveAttribute("aria-current", "step");
  await general.click();
  await expect(task).toHaveText("Ready to order");
  await button(sheet, "Mark ordered").click();
  await expect(task).toHaveText("Ordered");
  await expect(finish).toBeDisabled();
  await chain.first().click();
  await expect(sheet.locator(".mfg-type")).toBeDisabled();
  await expect(button(sheet, "Reopen")).toBeHidden();
  await chain.nth(1).click();
  await general.click();
  await button(sheet, "Mark received").click();
  await expect(task).toHaveText("Received");
  await checkProgress(1);
  await finish.click();
  await expect(task).toHaveText("Ready");
  await checkProgress(2);
  await expect(inspect).toHaveAttribute("aria-current", "step");
  await expect(inspect.locator(".mfg-owner")).toHaveText("Wyatt");
  const tasks = async () =>
    (await (await context.request.get("/api/tasks")).json()).tasks;
  expect(
    (await tasks())
      .filter((task) => task.bucket === "ready")
      .map((task) => task.opId),
  ).toEqual([(await f.plan()).operations[2].id]);
  await chain.nth(1).click();
  await general.click();
  await button(sheet, "Reopen").click();
  await expect(task).toHaveText("Received");
  await checkProgress(1);
  await button(sheet, "Undo receipt").click();
  await button(sheet, "Undo order").click();
  await expect(task).toHaveText("Ready to order");
  await chain.first().click();
  await mill.getByRole("checkbox", { name: "Mill complete" }).click();
  await expect(task).toHaveText("Ready");
  await checkProgress(0);
  await button(sheet, "Time & cost").click();
  await sheet.getByLabel("Setup time", { exact: true }).fill("12");
  await sheet.getByLabel("Setup time", { exact: true }).blur();
  await expect.poll(async () => (await f.plan()).operations[0].setup).toBe(12);
  await page.reload();
  await view.locator(":scope > summary").click();
  await mill.locator(".mfg-reveal").click();
  await expect(sheet).toContainText("Machine both faces.");
  await expect(task).toHaveText("Ready");
});

test("inline operations can be named, duplicated, moved by keyboard and removed without leaving blank rows", async ({
  page,
  context,
  request,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const f = await setup(page, context, request);
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]'),
    rows = view.locator(".mfg-operation[data-mfg-operation]");
  const click = async (scope, name) =>
    scope.getByRole("button", { name, exact: true }).click();
  await view.locator(":scope > summary").click();
  await click(view, "Add operation");
  await view.getByLabel("Operation name").press("Escape");
  await expect(rows).toHaveCount(0);
  await click(view, "Add operation");
  await view.getByLabel("Operation name").fill("Spot face");
  await view.getByLabel("Operation name").press("Enter");
  const sheet = workbook(view);
  await click(sheet, "Spot face options");
  await click(sheet, "Duplicate");
  await expect(rows).toHaveCount(2);
  await sheet.locator(".mfg-type").click();
  await pick(sheet, "Inspect");
  await closeBook(view);
  await rows.last().locator(".mfg-reveal").press("Alt+ArrowUp");
  await expect(rows.first().locator(".mfg-reveal")).toContainText("Inspect");
  await expect
    .poll(async () => (await f.plan()).operations.map((op) => op.title))
    .toEqual(["Inspect", "Spot face"]);
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await rows.first().locator(".mfg-reveal").press("Alt+ArrowDown");
  await expect(rows.first().locator(".mfg-reveal")).toContainText("Inspect");
  await rows.first().locator(".mfg-reveal").click();
  await expect(sheet.locator(".mfg-more")).toBeHidden();
  const remove = button(sheet, "Delete operation");
  await expect(remove).toBeHidden();
  await click(sheet, "Edit to update");
  await expect(remove).toBeVisible();
  await click(sheet, "Add detail");
  await remove.click();
  await expect(sheet).toContainText("Finish or cancel the open detail first.");
  await expect(button(sheet, "Delete")).toHaveCount(0);
  await click(sheet, "Cancel");
  await remove.click();
  await expect(button(sheet, "Keep")).toBeFocused();
  await click(sheet, "Keep");
  await expect(remove).toBeFocused();
  await expect(rows).toHaveCount(2);
  await closeBook(view);
  await expect(view.locator(".mfg-grip")).toHaveCount(0);
  await expect(view.getByText("⠿")).toHaveCount(0);
  for (const title of ["Inspect", "Spot face"]) {
    const selected = button(view, "Operation 1, " + title);
    await selected.click();
    await expect(selected).toHaveAttribute("aria-expanded", "true");
    await remove.click();
    await expect(sheet).toContainText("Delete " + title + " from this part?");
    await click(sheet, "Delete");
    await saved(view);
    await expect(selected).toHaveCount(0);
    await expect(sheet.locator(".mfg-sheet")).toBeHidden();
  }
  await expect(rows).toHaveCount(0);
  await expect.poll(async () => (await f.plan()).operations).toHaveLength(0);
  expect(errors).toEqual([]);
});

test("A single build switches to a reusable setup without duplicating tasks or losing its completed steps", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, context, request);
  await f.singleBuild("Inspect");
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  const reveal = async () => {
    if (!(await view.evaluate((e) => e.open)))
      await view.locator(":scope > summary").click();
  };
  await reveal();
  await expect(button(view, "Add operation")).toBeHidden();
  await button(view, "Operation 1, Inspect").click();
  await button(view, "Inspect options").click();
  await expect(button(view, "Duplicate")).toHaveCount(0);
  await button(view, "Close options").click();
  const sheet = workbook(view);
  const person = sheet.getByRole("combobox", { name: "Assigned to" });
  await person.fill("R");
  await sheet.getByRole("option", { name: "Ryan", exact: true }).click();
  await saved(view);
  await button(sheet, "Complete").click();
  await expect(sheet.locator(".mfg-sheet")).toBeHidden();
  await expect(view.getByText("Single build", { exact: true })).toBeVisible();
  await expect(view.locator(".wo-archive")).toBeHidden();
  await button(view, "Use work orders").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Use work orders", exact: true })
    .click();
  await expect.poll(async () => (await f.plan()).workOrders).toBe(true);
  await page.reload();
  await reveal();
  await expect(button(view, "Create work order from part")).toBeVisible();
  const history = view
    .locator("summary")
    .filter({ hasText: "Production history" });
  await history.click();
  await expect(view.locator(".wo-archive")).toContainText("Inspect");
  const current = await f.plan();
  expect(current.operations[0].progress).toBeUndefined();
  expect(current.previousRun[0].progress.stage).toBe("completed");
});

test("A finished legacy build can repeat as a work order without a separate conversion or a write on read", async ({
  page,
  context,
  request,
}) => {
  const f = await setup(page, context, request);
  await f.singleBuild("Inspect");
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  await view.locator(":scope > summary").click();
  await button(view, "Operation 1, Inspect").click();
  const sheet = workbook(view);
  await sheet.getByLabel("Assigned to", { exact: true }).fill("R");
  await sheet.getByRole("option", { name: "Ryan", exact: true }).click();
  await saved(view);
  await button(sheet, "Complete").click();
  await expect(sheet.locator(".mfg-sheet")).toBeHidden();
  const before = await f.plan();
  await page.reload();
  await button(page, "Create work order").click();
  await expect(button(view, "Use work orders")).toHaveCount(0);
  await expect(button(view, "Add operation")).toBeVisible();
  expect(await f.plan()).toEqual(before);
  await button(view, "Release work order").click();
  const order = page.locator(".shop-workspace .wo-dialog-host");
  await expect(order).toContainText("WO-1001");
  await button(order, "Done").click();
  await expect(button(view, "Open WO-1001")).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(params.get("project")).toBe(f.id);
  expect(params.get("item")).toBe(f.made.itemId);
  expect(params.get("occurrence")).toBe(f.made.occurrenceId);
  expect(params.get("show")).toBe("manufacturing");
  expect(params.has("workOrder")).toBe(false);
  const after = await f.plan();
  expect(after.workOrders).toBe(true);
  expect(after.operations[0].progress).toBeUndefined();
  expect(after.previousRun[0].progress).toEqual(before.operations[0].progress);
});

test("Assigned to switches between a person and a department. OSV accepts one-off names without changing either list", async ({
  page,
  context,
  request,
}, info) => {
  const f = await setup(page, context, request);
  await f.singleBuild("Mill");
  const directory = async () => (await context.request.get("/api/team")).json();
  const initial = await directory();
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  const sheet = workbook(view);
  await view.locator(":scope > summary").click();
  await button(view, "Operation 1, Mill").click();
  const assign = sheet.getByRole("combobox", { name: "Assigned to" });
  const operation = async () => (await f.plan()).operations[0];
  await expect(sheet.getByLabel("Department", { exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("radio", { name: "In house" })).toBeChecked();
  await assign.fill("Rya");
  await sheet.getByRole("option", { name: "Ryan", exact: true }).click();
  await saved(view);
  expect((await operation()).assigneeId).toBeTruthy();
  await assign.fill("Mill");
  await sheet.getByRole("option", { name: "Mill (department)" }).click();
  await saved(view);
  expect(await operation()).toMatchObject({ department: "Mill", assignee: "" });
  expect((await operation()).assigneeId).toBeUndefined();
  await expect(sheet.locator(".mfg-task")).toHaveText("In queue");
  await sheet.getByRole("radio", { name: "OSV" }).check();
  const vendor = sheet.getByLabel("Vendor name", { exact: true });
  await vendor.fill("One-time grinding");
  await vendor.press("Enter");
  await saved(view);
  expect(await operation()).toMatchObject({
    source: "outside",
    department: "Mill",
    vendor: "One-time grinding",
  });
  expect((await operation()).vendorId).toBeUndefined();
  await closeBook(view);
  await page.reload();
  if (!(await view.evaluate((e) => e.open)))
    await view.locator(":scope > summary").click();
  await view.getByRole("button", { name: /^Operation \d+, Mill$/ }).click();
  await expect(assign).toHaveValue("Mill queue");
  await expect(vendor).toHaveValue("One-time grinding");
  await expect(sheet.getByRole("radio", { name: "OSV" })).toBeChecked();
  await assign.fill("Wyatt");
  await assign.blur();
  await vendor.fill("One-time polishing");
  await vendor.blur();
  await saved(view);
  expect(await operation()).toMatchObject({
    assignee: "Wyatt",
    vendor: "One-time polishing",
  });
  expect((await operation()).department).toBeUndefined();
  expect((await directory()).revision).toBe(initial.revision);
  await sheet.screenshot({ path: info.outputPath("source.png") });
});

for (const mode of ["Single build", "Reusable setup"]) {
  test(
    mode +
      " reorders the open operation sequence without changing the selected editor",
    async ({ page, context, request }) => {
      const f = await setup(page, context, request);
      const single = mode === "Single build";
      const original = ["Saw", "Mill", "Inspect"];
      if (single) await f.singleBuild(...original);
      await f.show(f.made);
      const view = page.locator('[data-section="manufacturing"]');
      const sheet = workbook(view);
      const rows = sheet.locator(".mfg-chain-row .mfg-reveal");
      const titles = rows.locator(".mfg-overview > span:last-child");
      await view.locator(":scope > summary").click();
      if (!single)
        for (const name of original) {
          await button(view, "Add operation").click();
          await pick(view, name);
          await closeBook(view);
        }
      await view.getByRole("button", { name: /^Operation \d+, Mill$/ }).click();
      await button(sheet, "Add detail").click();
      await rows.last().press("Alt+ArrowUp");
      await expect(titles).toHaveText(original);
      await expect(sheet).toContainText(
        "Finish or cancel the open detail first.",
      );
      await button(sheet, "Cancel").click();

      await rows.last().dragTo(rows.first());
      await expect(titles).toHaveText(["Inspect", "Saw", "Mill"]);
      await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
      await expect(sheet.locator(".mfg-type")).toHaveText("Mill");
      if (single) {
        await expect(
          sheet.locator(".mfg-operation[aria-current=step] .mfg-reveal"),
        ).toContainText("Inspect");
        await expect(sheet.locator(".mfg-state input:checked")).toHaveCount(0);
      }
      await expect(rows.first()).toBeFocused();
      await rows.first().press("Alt+ArrowDown");
      const reordered = ["Saw", "Inspect", "Mill"];
      await expect(titles).toHaveText(reordered);
      await expect(rows.nth(1)).toBeFocused();
      await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
      await saved(view);
      expect((await f.plan()).operations.map((op) => op.title)).toEqual(
        reordered,
      );

      await page.reload();
      if (!(await view.evaluate((e) => e.open)))
        await view.locator(":scope > summary").click();
      await button(page, "Done editing").click();
      await view.getByRole("button", { name: /^Operation \d+, Mill$/ }).click();
      await rows.last().press("Alt+ArrowUp");
      await expect(titles).toHaveText(reordered);
    },
  );
}

test("priority and vendor timing survive reload, apply by batch and reset on source change", async ({
  page,
  context,
  request,
}) => {
  const f = await setup(page, context, request);
  const view = page.locator('[data-section="manufacturing"]');
  const sheet = workbook(view);
  const lead = sheet.locator(".mfg-lead");
  await f.show(f.made);
  await view.locator(":scope > summary").click();
  await button(view, "Add operation").click();
  await pick(view, "Heat treat");
  await sheet.getByRole("radio", { name: "OSV" }).check();
  await button(sheet, "Time & cost").click();
  await expect(lead).toContainText("Standard · 15 workdays");
  await sheet.getByLabel("Part priority", { exact: true }).selectOption("p1");
  await expect(lead).toContainText(
    "Priority 1 · 3 workdays · Confirm expedite fee",
  );
  const days = sheet.getByLabel("Priority 1 workdays");
  await days.fill("2");
  await days.blur();
  const fee = sheet.getByLabel("Priority 1 expedite fee");
  await fee.fill("112.50");
  await fee.blur();
  await expect(lead).toContainText("Priority 1 · 2 workdays · $112.50");
  await expect(sheet.locator(".mfg-time-total")).toContainText(
    "$112.50 expedite",
  );
  await sheet.getByLabel("Operation priority").selectOption("filler");
  await expect(lead).toContainText("Filler capacity unconfirmed");
  await expect.poll(f.plan).toMatchObject({
    priority: "p1",
    operations: [{ priority: "filler", timing: { p1: 2, p1Fee: 112.5 } }],
  });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.reload();
  const open = button(view, "Operation 1, Heat treat");
  await expect(view).toBeVisible();
  if (!(await open.isVisible())) await view.locator(":scope > summary").click();
  const quote = button(view, "Quote lead time");
  await quote.click();
  await expect(view.locator(".quote-summary")).toContainText(
    "Filler capacity unconfirmed",
  );
  await quote.click();
  await open.click();
  await button(sheet, "Time & cost").click();
  await expect(lead).toContainText("Filler capacity unconfirmed");
  await sheet.getByLabel("Operation priority").selectOption("");
  await expect(lead).toContainText("Priority 1 · 2 workdays · $112.50");
  expect(
    await lead.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await lead.screenshot({ path: test.info().outputPath("mobile-lead.png") });
  await button(sheet, "General").click();
  await sheet.getByText("More fields", { exact: true }).click();
  // The source change rebuilds the row and folds More fields closed.
  await sheet.getByRole("radio", { name: "In house" }).click();
  await expect
    .poll(async () => (await f.plan()).operations[0].source)
    .toBe("in-house");
  const [op] = (await f.plan()).operations;
  expect(op.priority).toBeUndefined();
  expect(op.timing).toBeUndefined();
});
