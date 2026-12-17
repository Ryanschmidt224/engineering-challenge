import { test, expect } from "@playwright/test";

const origin = "http://127.0.0.1:4173";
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
  return { show, made, purchased, plan, base, id };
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
  await control.click();
  await row
    .getByRole("option", { name: "Enter new name…", exact: true })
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
  await f.show(f.purchased);
  await expect(page.locator(".project-part-title")).toHaveText("Stock bearing");
  const view = page.locator('[data-section="manufacturing"]');
  await expect(view).toHaveCount(0);
  await f.show(f.made);
  await view.locator(":scope > summary").click();
  const add = view.getByRole("button", { name: "Add operation", exact: true });
  const rows = view.locator("[data-mfg-operation]");
  const fill = async (scope, label, value) => {
    const input = scope.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.blur();
  };
  await add.click();
  const mill = rows.first();
  await pick(view, "Mill");
  await addName(page, mill, "Ryan");
  await expect(mill.locator(".mfg-task")).toHaveText("Ready");
  await expect(mill.locator(".mfg-task")).toHaveAttribute(
    "href",
    "/tasks.html?project=" + f.id + "&item=" + f.made.itemId,
  );
  await fill(mill, "Setup time", "69");
  await fill(mill, "Machine time", "33");
  await fill(mill, "Labor time", "212");
  await expect(mill.getByLabel("Labor time", { exact: true })).toHaveCSS(
    "appearance",
    "textfield",
  );
  await expect(mill.getByLabel("Cost / part", { exact: true })).toHaveCount(0);
  const millDetails = mill.getByRole("button", {
    name: "Details for Mill",
    exact: true,
  });
  const millCount = millDetails.locator(".mfg-child-count");
  await expect(millCount).toBeHidden();
  await millDetails.click();
  const more = (scope) =>
    scope.getByRole("button", { name: "Add detail", exact: true }).last();
  const choose = async (scope, kind) => {
    await more(scope).click();
    await scope
      .getByLabel("Add to operation", { exact: true })
      .selectOption(kind);
  };
  const done = (scope) =>
    scope.getByRole("button", { name: "Done", exact: true });
  await more(mill).click();
  await expect(
    mill.getByLabel("Add to operation").locator("option"),
  ).toHaveText([
    "Choose…",
    "Fixture",
    "Linked Document",
    "Note",
    "Photo",
    "Manufacturing Instructions",
  ]);
  await mill.getByLabel("Add to operation").selectOption("document");
  await fill(mill, "Linked Document", "https://example.test/mill-setup.pdf");
  await done(mill).click();
  await expect(millCount).toHaveText("1");
  await expect(millDetails).toHaveAccessibleDescription("1 entry");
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
  await expect(mill.getByLabel("Instructions")).toHaveValue(/Workholding/);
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
  await millDetails.click();
  await expect(millDetails).toHaveAttribute("aria-expanded", "false");
  await expect(millCount).toBeVisible();
  await expect(millCount).toHaveText("6");

  await add.click();
  const outside = rows.nth(1);
  await pick(view, "Heat treat");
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
  await outside.getByLabel("Vendor name", { exact: true }).click();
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
  await fill(outside, "Cost / part", "0");
  await expect(outside.getByLabel("Cost / batch", { exact: true })).toHaveCount(
    0,
  );
  await fill(outside, "Cost / part", "");
  await outside.getByRole("button", { name: "Per batch" }).click();
  await fill(outside, "Cost / batch", "200");
  await outside
    .getByRole("button", { name: "Details for Heat treat", exact: true })
    .click();
  await choose(outside, "instructions");
  await outside
    .getByLabel("Instruction template", { exact: true })
    .selectOption({ label: "CNC mill setup" });
  await done(outside).click();
  await expect(outside).toContainText("Workholding: fixture or vise");
  await outside
    .getByRole("button", { name: "Details for Heat treat", exact: true })
    .click();
  await view
    .getByRole("button", { name: "Cost estimate", exact: true })
    .click();
  await fill(view, "Estimate quantity", "4");
  await expect(view).toContainText("$50.00 (outside cost only)");
  await expect(view).toContainText("15 h 17 min labor");
  const handle = mill.getByRole("button", {
    name: "Mill",
    exact: true,
  });
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await outside.locator(".mfg-operation-line").boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height - 3, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(view.locator(".mfg-chooser")).toHaveCount(0);
  await expect(rows.first().locator(".mfg-type")).toHaveText("Heat treat");
  await expect
    .poll(async () => (await f.plan())?.operations.map((row) => row.title))
    .toEqual(["Heat treat", "Mill"]);
  await expect(rows.first().locator(".mfg-task")).toHaveText("Ready to order");
  await expect(rows.nth(1).locator(".mfg-task")).toHaveText("Upcoming");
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
    const header = view
      .locator(".mfg-head")
      .getByText("Setup / batch", { exact: true });
    const inlineLabel = await rows
      .last()
      .locator(".mfg-measure")
      .first()
      .evaluate((cell) => getComputedStyle(cell, "::before").content);
    expect(
      (await header.isVisible()) || inlineLabel.includes("Setup / batch"),
    ).toBe(true);
  }
  await page.reload();
  await view.locator(":scope > summary").click();
  await expect(rows.first().locator(".mfg-overview")).toBeVisible();
  await view.getByRole("button", { name: "Show fields", exact: true }).click();
  await expect(
    rows.first().getByLabel("Assigned to", { exact: true }),
  ).toHaveValue("Ryan");
  await expect(
    rows.first().getByLabel("Vendor name", { exact: true }),
  ).toHaveValue("Phx heat treat");
  await view.screenshot({
    path: testInfo.outputPath("manufacturing-phone.png"),
  });
  await expect(
    rows.first().getByLabel("Cost / batch", { exact: true }),
  ).toBeHidden();
  await rows
    .first()
    .getByRole("button", { name: "Details for Heat treat" })
    .click();
  await expect(
    rows.first().getByLabel("Cost / batch", { exact: true }),
  ).toBeVisible();
  await expect(
    rows.first().getByLabel("Cost / batch", { exact: true }),
  ).toHaveValue("200");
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
  await view.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    view.getByRole("button", { name: "Retry", exact: true }),
  ).toBeHidden();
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
  const operation = view.getByRole("button", {
    name: "Details for Mill",
    exact: true,
  });
  await operation.click();
  const names = [
    "First side",
    "Flip and finish",
    "Side holes",
    "Final machining",
  ];
  const sections = view.locator(".mfg-setup");
  for (const [index, name] of names.entries()) {
    await view.getByRole("button", { name: "Add setup", exact: true }).click();
    await expect(operation.locator(".mfg-child-count")).toHaveText(
      String(index + 1),
    );
    const section = sections.nth(index);
    const control = section.getByLabel("Setup " + (index + 1) + " name");
    await expect(control).toBeFocused();
    await control.fill(name);
    await control.blur();
    await section
      .getByRole("button", { name: "Add detail", exact: true })
      .click();
    await section.getByLabel("Add to operation").selectOption("note");
    await section.getByLabel("Note", { exact: true }).fill("Notes for " + name);
    await section.getByRole("button", { name: "Done", exact: true }).click();
    await section.locator(":scope > summary").click();
    await expect(
      section.locator(":scope > summary .mfg-child-count"),
    ).toHaveText("1");
  }
  await expect
    .poll(async () =>
      (await f.plan())?.operations[0]?.setups?.map(
        (setup) => setup.details[0]?.value,
      ),
    )
    .toEqual(names.map((name) => "Notes for " + name));

  await page.reload();
  await view.locator(":scope > summary").click();
  await expect(operation).toHaveAccessibleDescription("4 setups");
  await expect(operation.locator(".mfg-child-count")).toBeVisible();
  await operation.click();
  await expect(sections).toHaveCount(4);
  const third = sections.nth(2);
  await third.locator(":scope > summary").click();
  await expect(
    third.getByText("Notes for Side holes", { exact: true }),
  ).toBeVisible();
  await expect(
    sections.first().getByText("Notes for First side", { exact: true }),
  ).toBeHidden();
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await view.screenshot({
    path: testInfo.outputPath("manufacturing-view.png"),
  });
  await page.getByRole("button", { name: "Edit page", exact: true }).click();
  await third.getByRole("button", { name: "Remove note", exact: true }).click();
  await expect(third.locator(":scope > summary .mfg-child-count")).toBeHidden();
});

test("typed suggestions preserve the existing assignment until chosen and track renamed people", async ({
  page,
  context,
  request,
}) => {
  const f = await setup(page, context, request);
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
  await view.getByRole("button", { name: "Add operation" }).click();
  await pick(view, "Inspect");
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
    assignee: "Reese",
  });
  await change("archive", { id });
  await page.evaluate(() => window.dispatchEvent(new Event("bs-team-changed")));
  await expect(status).toHaveText("Needs assignee");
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
  const result = await context.request.patch(
    f.base + "/items/" + f.made.itemId + "/manufacturing",
    {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        occurrenceId: f.made.occurrenceId,
        expectedRevision: f.purchased.revision,
        plan: {
          operations: [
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
          ],
          builds: [],
          quantity: null,
          rate: null,
        },
      },
    },
  );
  expect(result.ok(), await result.text()).toBe(true);
  await page.setViewportSize({ width: 1200, height: 900 });
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]');
  const rows = view.locator("[data-mfg-operation]");
  const op = rows.first();
  const show = async () => {
    await view.locator(":scope > summary").click();
    await view
      .getByRole("button", { name: "Show fields", exact: true })
      .click();
  };
  await show();
  await expect(op.locator(".mfg-overview")).toContainText("Needs assignee");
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
  await view.screenshot({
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
  await rows
    .nth(1)
    .getByRole("button", { name: "Inspect", exact: true })
    .press("Alt+ArrowUp");
  await expect(op.locator(".mfg-type")).toHaveText("Order material");
  await op.getByRole("button", { name: "Details for Order material" }).click();
  await expect(op).toContainText("Undo progress before");
  await expect(
    op.getByRole("button", { name: "Remove operation" }),
  ).toHaveCount(0);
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
  await expect(cost).toHaveValue("");
  await cost.fill("26");
  await cost.blur();
  await op.getByLabel("Vendor name", { exact: true }).click();
  await op.getByRole("option", { name: "In house", exact: true }).click();
  await expect(cost).toHaveCount(0);
  await expect(op.getByLabel("Setup time", { exact: true })).toBeVisible();
  await op.getByLabel("Vendor name", { exact: true }).click();
  await op
    .getByRole("option", { name: "Valley Heat Treat", exact: true })
    .click();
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
  await page.setViewportSize({ width: 1440, height: 1000 });
  await f.show(f.made);
  const view = page.locator('[data-section="manufacturing"]'),
    rows = view.locator("[data-mfg-operation]");
  await view.locator(":scope > summary").click();
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  for (const [i, title, person] of [
    [0, "Mill", "Ryan"],
    [1, "Heat treat", "Wes"],
    [2, "Inspect", "Wyatt"],
  ]) {
    await button(view, "Add operation").click();
    await pick(view, title);
    const step = rows.nth(i);
    await step.getByLabel("Assigned to", { exact: true }).fill(person[0]);
    await step.getByRole("option", { name: person, exact: true }).click();
    if (i === 1) await addName(page, step, "Valley Heat Treat", true);
    await expect(step.getByLabel("Assigned to", { exact: true })).toHaveValue(
      person,
    );
  }
  const mill = rows.nth(0),
    outside = rows.nth(1),
    inspect = rows.nth(2);
  const progress = view.locator(".mfg-progress");
  const checkOverview = async (row, title, status, person) => {
    const overview = row.locator(".mfg-overview");
    await expect(overview).toBeVisible();
    for (const label of [title, status])
      await expect(overview).toContainText(label, { useInnerText: true });
    const assignment = row.locator("select.mfg-quick-person:visible");
    if (await assignment.count())
      await expect(assignment.locator("option:checked")).toHaveText(person);
    else await expect(overview).toContainText(person, { useInnerText: true });
  };
  await button(view, "Hide fields").click();
  await expect(progress).toContainText("Operation 1 of 3");
  await expect(mill.locator(".mfg-type")).toBeHidden();
  await checkOverview(mill, "Mill", "Ready", "Ryan");
  await checkOverview(outside, "Heat treat", "Next", "Wes");
  await checkOverview(inspect, "Inspect", "Not started", "Wyatt");
  const open = async (row) => row.locator(".mfg-reveal").click();
  await open(mill);
  await button(mill, "Add instructions").click();
  await mill
    .getByLabel("Manufacturing instructions", { exact: true })
    .fill("Machine both faces. Leave 0.010 in. for finish grinding.");
  await expect(button(mill, "Complete")).toBeDisabled();
  await button(mill, "Done").click();
  await expect(mill.locator(".mfg-next")).toContainText("Heat treat");
  await expect(mill.locator(".mfg-next")).toContainText("Wes");
  await expect(button(mill, "Complete")).toBeEnabled();
  await page.mouse.move(0, 0);
  await view.screenshot({
    path: testInfo.outputPath("manufacturing-handoff.png"),
  });
  await button(mill, "Complete").click();
  await expect(outside.locator(".mfg-task")).toHaveText("Ready to order");
  await expect(progress).toContainText("Operation 2 of 3");
  await expect(progress).toContainText("1 of 3 complete");
  await checkOverview(mill, "Mill", "Complete", "Ryan");
  await checkOverview(outside, "Heat treat", "Ready to order", "Wes");
  await checkOverview(inspect, "Inspect", "Next", "Wyatt");
  await expect(mill.locator(".mfg-type")).toBeDisabled();
  await open(outside);
  await button(outside, "Mark ordered").click();
  await expect(outside.locator(".mfg-task")).toHaveText("Ordered");
  await expect(button(mill, "Reopen")).toBeHidden();
  await button(outside, "Mark received").click();
  await expect(outside.locator(".mfg-task")).toHaveText("Received");
  await expect(inspect.locator(".mfg-task")).toHaveText("Upcoming");
  await button(outside, "Complete").click();
  await expect(inspect.locator(".mfg-task")).toHaveText("Ready");
  await expect(progress).toContainText("Operation 3 of 3");
  await checkOverview(inspect, "Inspect", "Ready", "Wyatt");
  const tasks = async () =>
    (await (await context.request.get("/api/tasks")).json()).tasks;
  expect(
    (await tasks())
      .filter((task) => task.bucket === "ready")
      .map((task) => task.opId),
  ).toEqual([(await f.plan()).operations[2].id]);
  await button(outside, "Reopen").click();
  await expect(outside.locator(".mfg-task")).toHaveText("Received");
  await expect(inspect.locator(".mfg-task")).toHaveText("Upcoming");
  await button(outside, "Undo receipt").click();
  await button(outside, "Undo order").click();
  await button(mill, "Reopen").click();
  await expect(mill.locator(".mfg-task")).toHaveText("Ready");
  await expect(progress).toContainText("Operation 1 of 3");
  await mill.getByLabel("Setup time", { exact: true }).fill("12");
  await mill.getByLabel("Setup time", { exact: true }).blur();
  await expect.poll(async () => (await f.plan()).operations[0].setup).toBe(12);
  await page.reload();
  await view.locator(":scope > summary").click();
  await open(mill);
  await expect(mill).toContainText("Machine both faces.");
  await expect(mill.locator(".mfg-task")).toHaveText("Ready");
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
    rows = view.locator("[data-mfg-operation]");
  const click = async (scope, name) =>
    scope.getByRole("button", { name, exact: true }).click();
  await view.locator(":scope > summary").click();
  await click(view, "Add operation");
  await view.getByLabel("Operation name").press("Escape");
  await expect(rows).toHaveCount(0);
  await click(view, "Add operation");
  await view.getByLabel("Operation name").fill("Spot face");
  await view.getByLabel("Operation name").press("Enter");
  await click(rows.first(), "Spot face options");
  await click(rows.first(), "Duplicate");
  await expect(rows).toHaveCount(2);
  await rows.last().locator(".mfg-type").click();
  await pick(view, "Inspect");
  await rows.last().locator(".mfg-reveal").press("Alt+ArrowUp");
  await expect(rows.first().locator(".mfg-type")).toHaveText("Inspect");
  await expect
    .poll(async () => (await f.plan()).operations.map((op) => op.title))
    .toEqual(["Inspect", "Spot face"]);
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await rows.first().locator(".mfg-reveal").press("Alt+ArrowDown");
  await expect(rows.first().locator(".mfg-title .mfg-read-cell")).toHaveText(
    "Inspect",
  );
  await expect(view.locator(".mfg-more").first()).toBeHidden();
  await page.getByRole("button", { name: "Edit page", exact: true }).click();
  await expect(view.locator(".mfg-grip")).toHaveCount(0);
  await expect(view.getByText("⠿")).toHaveCount(0);
  for (const title of ["Inspect", "Spot face"]) {
    await rows.first().locator(".mfg-reveal").click();
    await click(rows.first(), title + " options");
    await click(rows.first(), "Remove operation");
    await click(rows.first(), "Remove operation");
  }
  await expect(rows).toHaveCount(0);
  await expect.poll(async () => (await f.plan()).operations).toHaveLength(0);
  expect(errors).toEqual([]);
});
