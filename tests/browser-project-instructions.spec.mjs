import { engineeringFixture } from "./helpers/browser-engineering-file.mjs";
import { test, expect } from "@playwright/test";
async function setup(page, request, context) {
  const { cookie } = await (
      await request.post("/__test__/reset?engine=1")
    ).json(),
    at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: "http://127.0.0.1:4173",
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  let revision = null;
  const state = async () => {
    const value = await (await context.request.get(base + "/state")).json();
    revision = value.project.revision;
    return value;
  };
  const write = async (path, data, method = "POST") => {
    const response = await context.request.fetch(base + path, {
      method,
      headers: { origin: "http://127.0.0.1:4173" },
      data: {
        ...data,
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const value = await response.json();
    revision = value.revision;
    return value;
  };
  await write("", { name: "Instruction build", prefix: "BB", digits: 3 });
  const { itemId, occurrenceId } = await write("/items", {
    details: { name: "Board" },
  });
  const { stepId: first } = await write("/items/" + itemId + "/steps", {
    title: "Solder",
    body: "Keep connector square",
    detailedNote: "Inspect alignment before finishing the joints",
  });
  const { stepId: second } = await write("/items/" + itemId + "/steps", {
    title: "Inspect",
    body: "Inspect both joints",
  });
  await write("/items/" + itemId + "/records", {
    stepId: first,
    record: {
      type: "test",
      title: "Continuity",
      fields: { checked: "Terminals", result: "0.2 ohms" },
    },
  });
  await page.goto(
    "/project.html?" +
      new URLSearchParams({ project, item: itemId, occurrence: occurrenceId }),
  );
  const work = page.locator('[data-section="work-instructions"]');
  await expect(work).not.toHaveAttribute("open", "");
  await expect(
    page.locator('[data-section="item-build-test-log"]'),
  ).not.toHaveAttribute("open", "");
  await work.locator(":scope > summary").click();
  return {
    project,
    itemId,
    occurrenceId,
    first,
    second,
    base,
    state,
    write,
    work: page.locator('[data-section="work-instructions"]'),
  };
}
for (const width of [1440, 390])
  test(
    "approved checklist links, three fields and real photos persist at " +
      width,
    async ({ page, request, context }) => {
      await page.setViewportSize({ width, height: 1000 });
      const f = await setup(page, request, context),
        w = f.work;
      await expect(page.locator(".wi-save-status")).toBeHidden();
      const sectionGaps = await page
        .locator(".wi-workspace")
        .evaluate((host) => {
          const work = host.getBoundingClientRect();
          const section = host.nextElementSibling;
          const log = section.getBoundingClientRect();
          const cad = section.nextElementSibling.getBoundingClientRect();
          return {
            betweenInstructionsAndLog: log.top - work.bottom,
            betweenLogAndCad: cad.top - log.bottom,
          };
        });
      expect(
        Math.abs(
          sectionGaps.betweenLogAndCad - sectionGaps.betweenInstructionsAndLog,
        ),
      ).toBeLessThanOrEqual(1);
      await expect(w.locator(".wi-list")).toBeHidden();
      await expect(w).toContainText("0.2 ohms");
      await expect(w.locator(".wi-checklist-extras").first()).toHaveText(
        "Details",
      );
      await w
        .getByRole("button", {
          name: "Open detailed instructions: Solder",
          exact: true,
        })
        .click();
      await expect(
        w.getByRole("navigation", { name: "Instruction list", exact: true }),
      ).toBeVisible();
      let step = w.locator("[data-wi-step]").first();
      await step
        .getByRole("button", { name: "Edit step", exact: true })
        .click();
      let d = page.getByRole("dialog", { name: "Edit step", exact: true });
      await expect(d.locator(".field-row")).toHaveCount(3);
      await d
        .getByLabel("Checklist Note", { exact: true })
        .fill("Short acceptance check");
      await d
        .getByLabel("Detailed Note", { exact: true })
        .fill("Long method only in Detailed");
      await d.getByLabel("Add photos", { exact: true }).setInputFiles({
        name: "connector.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      await expect(d.getByRole("alert")).toContainText("Photos uploaded");
      await d
        .getByRole("button", { name: "Delete photo", exact: true })
        .click();
      const photoDelete = page.getByRole("dialog", {
        name: "Delete photo",
        exact: true,
      });
      await expect(photoDelete).toContainText(/saved connections/);
      await expect(
        photoDelete.getByRole("button", {
          name: "Delete unavailable",
          exact: true,
        }),
      ).toBeDisabled();
      await photoDelete
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await d.getByRole("button", { name: "Save step", exact: true }).click();
      await expect(d).not.toBeVisible();
      await expect(page.locator(".wi-save-status")).toBeHidden();
      await expect(page.locator(".wi-save-status")).toHaveText("");
      await expect(
        step.getByRole("img", { name: "connector.png", exact: true }),
      ).toBeVisible();
      await w
        .getByRole("button", { name: "Back to checklist", exact: true })
        .click();
      await expect(w).toContainText("Short acceptance check");
      await expect(w).not.toContainText("Long method only in Detailed");
      await expect(w.locator(".wi-checklist-extras").first()).toHaveText(
        "Details · 1 photo",
      );
      await expect(w.locator("img")).toHaveCount(0);
      await w
        .getByRole("checkbox", {
          name: "Complete entry: Continuity",
          exact: true,
        })
        .check();
      await w
        .getByRole("button", {
          name: "Open detailed instructions: Continuity",
          exact: true,
        })
        .click();
      await expect(
        w.getByRole("heading", { name: "Continuity", exact: true }),
      ).toBeFocused();
      await w
        .getByRole("button", { name: "Back to checklist", exact: true })
        .click();
      await expect(
        w.getByRole("checkbox", {
          name: "Complete entry: Continuity",
          exact: true,
        }),
      ).toBeChecked();
      await page.reload();
      await f.work.locator(":scope > summary").click();
      await expect(
        w.getByRole("checkbox", {
          name: "Complete entry: Continuity",
          exact: true,
        }),
      ).toBeChecked();
      await w.getByRole("button", { name: "Detailed", exact: true }).click();
      const list = w.getByRole("navigation", {
        name: "Instruction list",
        exact: true,
      });
      await expect(list.locator(":scope > button").last()).toHaveText(
        "Add step",
      );
      await expect(
        w
          .locator(".wi-toolbar")
          .getByRole("button", { name: "Add step", exact: true }),
      ).toHaveCount(0);
      await list.getByRole("button", { name: "Add step", exact: true }).click();
      d = page.getByRole("dialog", { name: "Add step", exact: true });
      await d.getByLabel("Title", { exact: true }).fill("Fit enclosure");
      await d.getByRole("button", { name: "Save step", exact: true }).click();
      await expect(d).not.toBeVisible();
      step = w.locator("[data-wi-step]").filter({
        has: page.getByRole("heading", {
          name: "Fit enclosure",
          exact: true,
        }),
      });
      await expect(
        step.getByRole("button", { name: "Add entry", exact: true }),
      ).toBeFocused();
      await step
        .getByRole("button", { name: "Add entry", exact: true })
        .click();
      d = page.getByRole("dialog", { name: "Add entry", exact: true });
      await expect(d.getByLabel("Parent entry", { exact: true })).toHaveCount(
        0,
      );
      await d.getByLabel("Title", { exact: true }).fill("Check clearance");
      await d
        .getByLabel("Checklist Note", { exact: true })
        .fill("Cable clears the lid");
      await d
        .getByLabel("Detailed Note", { exact: true })
        .fill("Check with the lid fully seated");
      await d.getByRole("button", { name: "Save entry", exact: true }).click();
      await expect(d).not.toBeVisible();
      await page.reload();
      await f.work.locator(":scope > summary").click();
      await expect(w).toContainText("Check with the lid fully seated");
      expect(
        (await f.state()).steps.find((s) => s.title === "Fit enclosure"),
      ).toBeTruthy();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
    },
  );
test("a lost committed step save retries once, and stale edits retain the draft for review", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  await f.work
    .getByRole("navigation", { name: "Instruction list", exact: true })
    .getByRole("button", { name: "Add step", exact: true })
    .click();
  let d = page.getByRole("dialog", { name: "Add step", exact: true });
  await d.getByLabel("Title", { exact: true }).fill("One new step");
  let lost = false;
  await page.route("**/items/" + f.itemId + "/steps", async (route) => {
    if (!lost) {
      lost = true;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await d.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(d.getByRole("alert")).not.toBeEmpty();
  await d.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(d).not.toBeVisible();
  expect(
    (await f.state()).steps.filter((s) => s.title === "One new step"),
  ).toHaveLength(1);
  const step = f.work.locator("[data-wi-step]").first();
  await step.getByRole("button", { name: "Edit step", exact: true }).click();
  d = page.getByRole("dialog", { name: "Edit step", exact: true });
  await d
    .getByLabel("Detailed Note", { exact: true })
    .fill("My retained draft");
  await f.state();
  await f.write("", { name: "Concurrent rename" }, "PATCH");
  await d.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(d.getByLabel("Detailed Note", { exact: true })).toHaveValue(
    "My retained draft",
  );
  await d
    .getByRole("button", { name: "Review newer changes", exact: true })
    .click();
  await d
    .getByRole("button", {
      name: "Use newer version after review",
      exact: true,
    })
    .click();
  await d.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(d).not.toBeVisible();
  await page.reload();
  await f.work.locator(":scope > summary").click();
  await expect(f.work).toContainText("My retained draft");
});
test("one log keeps older records and their instruction links and can draft from a new experiment", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context),
    logs = page.locator('[data-section="item-build-test-log"]'),
    path = "/items/" + f.itemId + "/records";
  await engineeringFixture(
    page,
    "initial-measurement.txt",
    "Recorded travel: 4 mm.",
  );
  const oldFileId = (await f.state()).files.find(
    (file) => file.name === "initial-measurement.txt",
  ).id;
  const { recordId: experimentId } = await f.write(path, {
    record: {
      type: "note",
      title: "Previous prototype",
      fields: {
        category: "development",
        prototype: "Prototype A",
        trying: "Check rotation",
        learned: "Leave room for the cable",
      },
    },
  });
  const { recordId: legacyId } = await f.write(path, {
    record: {
      type: "test",
      title: "Initial measurement",
      fields: {
        checked: "Slot travel",
        result: "4 mm",
        attachments: {
          result: [{ id: oldFileId, name: "Original measurements" }],
        },
      },
      fileIds: [oldFileId],
    },
  });
  await f.write("/steps/" + f.first, { sourceLogId: experimentId }, "PATCH");
  const preserved = (await f.state()).records.filter((r) =>
    [experimentId, legacyId].includes(r.id),
  );
  await page.reload();
  await expect(
    page.locator(
      '[data-section="development-log"], [data-section="instruction-existing-records"]',
    ),
  ).toHaveCount(0);
  await logs.locator(":scope > summary").click();
  const oldEntry = logs.locator('[data-record-id="' + legacyId + '"]');
  await expect(oldEntry).toHaveCount(1);
  await oldEntry.locator(":scope > summary").click();
  await expect(oldEntry.getByText("4 mm", { exact: true })).toBeVisible();
  await expect(
    oldEntry.getByRole("link", {
      name: "initial-measurement.txt",
      exact: true,
    }),
  ).toHaveAttribute("href", f.base + "/files/" + oldFileId);
  await expect(oldEntry).toContainText("Original measurements");
  await oldEntry
    .getByRole("button", { name: "Edit Initial measurement", exact: true })
    .click();
  await expect(page.getByLabel("Result", { exact: true })).toHaveValue("4 mm");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await logs
    .getByRole("button", { name: "Add log entry", exact: true })
    .click();
  let d = page.getByRole("dialog", {
    name: "Add build or test entry",
    exact: true,
  });
  await d.getByLabel("Title", { exact: true }).fill("Connector trial");
  await d.getByLabel("Date", { exact: true }).fill("2026-12-02");
  await expect(
    d.getByLabel("What was learned", { exact: true }),
  ).not.toBeVisible();
  await d
    .getByRole("heading", { name: "Prototype experiment", exact: true })
    .click();
  await d
    .getByLabel("What was tried", { exact: true })
    .fill("Check assembly clearance");
  await d
    .getByLabel("What was learned", { exact: true })
    .fill("Route the cable beside the connector");
  await d.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(d).not.toBeVisible();

  const trial = logs.locator(".project-log-entry").filter({
    has: page.getByRole("heading", { name: "Connector trial", exact: true }),
  });
  await expect(
    trial.getByText("Route the cable beside the connector", { exact: true }),
  ).toBeVisible();
  await trial
    .getByRole("button", { name: "Draft assembly instruction", exact: true })
    .click();
  d = page.getByRole("dialog", {
    name: "Draft assembly instruction",
    exact: true,
  });
  await expect(d.getByLabel("Detailed Note", { exact: true })).toHaveValue(
    "Route the cable beside the connector",
  );
  await d.getByLabel("Title", { exact: true }).fill("Check cable clearance");
  await d
    .getByRole("button", { name: "Save reviewed instruction", exact: true })
    .click();
  await expect(d).not.toBeVisible();
  await expect(f.work).toContainText("Check cable clearance");
  const saved = await f.state();
  expect(
    saved.records.filter((r) => [experimentId, legacyId].includes(r.id)),
  ).toEqual(preserved);
  const source = saved.records.find((r) => r.title === "Connector trial");
  expect(source.event_date).toBe("2026-12-02");
  expect(source.step_id).toBeNull();
  expect(
    saved.steps.find((s) => s.title === "Check cable clearance").source_log_id,
  ).toBe(source.id);
  expect(saved.steps.find((s) => s.id === f.first).source_log_id).toBe(
    experimentId,
  );

  await page.reload();
  await f.work.locator(":scope > summary").click();
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await f.work
    .getByRole("button", {
      name: "Log source: Previous prototype",
      exact: true,
    })
    .click();
  const earlier = logs.locator('[data-record-id="' + experimentId + '"]');
  await expect(earlier.getByText("Prototype A", { exact: true })).toBeVisible();
  await expect(
    earlier.getByText("Leave room for the cable", { exact: true }),
  ).toBeVisible();
});
test("pointer drag reorders real steps while the instruction pane auto-scrolls", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  for (let i = 0; i < 7; i++)
    await f.write("/items/" + f.itemId + "/steps", {
      title: "Long step " + i,
      body: "Instruction details.\n".repeat(12),
    });
  await page.reload();
  await f.work.locator(":scope > summary").click();
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  const pane = f.work.getByRole("region", {
    name: "Instruction steps (scrollable)",
    exact: true,
  });
  await pane.scrollIntoViewIfNeeded();
  const first = pane.locator("[data-wi-step]").first(),
    grip = await first.locator(":scope > summary .wi-grip").boundingBox(),
    box = await pane.boundingBox();
  const top = await page.evaluate(() => scrollY);
  await page.mouse.move(grip.x + 8, grip.y + 8);
  await page.mouse.down();
  await page.mouse.move(grip.x + 15, grip.y + 18);
  await page.mouse.move(box.x + 90, box.y + box.height - 8, { steps: 20 });
  await expect
    .poll(() => pane.evaluate((e) => e.scrollTop))
    .toBeGreaterThan(200);
  expect(Math.abs((await page.evaluate(() => scrollY)) - top)).toBeLessThan(2);
  await page.mouse.up();
  await expect
    .poll(async () => {
      const state = await f.state();
      return state.steps.sort((a, b) => a.sort_order - b.sort_order)[0].id;
    })
    .not.toBe(f.first);
});

test("instruction history uses dates and conceals duplicate saved instruction metadata", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  const saved = await f.write("/steps/" + f.first + "/revisions", {
    entryDetails: { whatChanged: "Connector setup saved" },
  });
  await page.reload();
  await f.work.locator(":scope > summary").click();
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  const step = f.work.locator('[data-wi-step="' + f.first + '"]');
  const history = step.locator('[data-section="instruction-revisions"]');
  await history.locator(":scope > summary").click();
  await expect(history).not.toContainText("Working revision");
  const entry = history.locator('[data-section="instruction-revision"]');
  await expect(entry).toHaveCount(1);
  const date = entry.locator(":scope > summary time");
  await expect(date).toHaveAttribute("datetime", /.+/);
  expect(Number.isFinite(Date.parse(await date.getAttribute("datetime")))).toBe(
    true,
  );
  await expect(entry.locator(":scope > summary")).not.toContainText("Revision");
  await entry.locator(":scope > summary").click();
  await expect(entry).toContainText("Connector setup saved");
  await expect(
    entry.getByRole("heading", { name: "Saved instruction", exact: true }),
  ).toHaveCount(0);
  await expect(
    entry.getByRole("heading", { name: "Solder", exact: true }),
  ).toHaveCount(0);
  await expect(entry).not.toContainText("Instruction revision");
  expect(
    (await f.state()).steps.find((s) => s.id === f.first).revision_level,
  ).toBe(1);
  const original = await (
    await context.request.get(f.base + "/history/" + saved.eventId)
  ).json();
  expect(original.event.payload.snapshot.steps[0].detailed_note).toBe(
    "Inspect alignment before finishing the joints",
  );
});

test("left instruction list shares step context actions and archives only after confirmation", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  const nav = page.getByRole("button", {
    name: "Show instruction Solder",
    exact: true,
  });
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await nav.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit page", exact: true }).click();
  await nav.click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Edit step", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Archive step", exact: true })
    .click();
  let dialog = page.getByRole("dialog", { name: "Archive step", exact: true });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(nav).toBeVisible();
  await nav.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Archive step", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Archive step", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(nav).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Show instruction Inspect", exact: true }),
  ).toBeVisible();
});

test("step checklist notes enforce 50 characters without truncating older notes", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  const old = "A".repeat(51);
  await f.write("/steps/" + f.first, { title: "Solder", body: old }, "PATCH");
  await page.reload();
  await f.work.locator(":scope > summary").click();
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(
    f.work.getByText("No entries yet.", { exact: true }),
  ).toHaveCount(0);
  const tile = f.work.locator("[data-wi-step]").filter({
    has: page.getByRole("heading", { name: "Solder", exact: true }),
  });
  await tile.getByRole("button", { name: "Edit step", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit step", exact: true });
  const note = dialog.getByLabel("Checklist Note", { exact: true });
  await expect(note).toHaveAttribute("maxlength", "50");
  await expect(note).toHaveValue(old);
  await dialog.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "50 characters or fewer",
  );
  expect((await f.state()).steps.find((s) => s.id === f.first).body).toBe(old);
  await note.fill("B".repeat(50));
  await dialog.getByRole("button", { name: "Save step", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect((await f.state()).steps.find((s) => s.id === f.first).body).toBe(
    "B".repeat(50),
  );
});

test("Delete checks links inside its dialog and deletes an unused step after confirmation", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  await f.write("/steps/" + f.first + "/revisions", {});
  await page.reload();
  await f.work.locator(":scope > summary").click();
  await f.work.getByRole("button", { name: "Detailed", exact: true }).click();
  await page
    .getByRole("button", { name: "Show instruction Solder", exact: true })
    .click({ button: "right" });
  const action = page.getByRole("menuitem", {
    name: "Delete step",
    exact: true,
  });
  await expect(action).toHaveAttribute("aria-disabled", "false");
  await action.click();
  const blocked = page.getByRole("dialog", {
    name: "Permanently delete step",
    exact: true,
  });
  await expect(blocked).toContainText(/used elsewhere/);
  await expect(
    blocked.getByRole("button", { name: "Delete unavailable", exact: true }),
  ).toBeDisabled();
  await blocked.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Show instruction Inspect", exact: true })
    .click({ button: "right" });
  await expect(action).toHaveAttribute("aria-disabled", "false");
  await action.click();
  const dialog = page.getByRole("dialog", {
    name: "Permanently delete step",
    exact: true,
  });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Show instruction Inspect", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Show instruction Inspect", exact: true })
    .click({ button: "right" });
  await expect(action).toHaveAttribute("aria-disabled", "false");
  await action.click();
  await dialog
    .getByRole("button", { name: "Delete step", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Show instruction Inspect", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Show instruction Solder", exact: true }),
  ).toBeVisible();
  expect((await f.state()).steps.map((s) => s.title)).toEqual(["Solder"]);
});

test("renumbered part deletion previews its history and leaves other parts intact", async ({
  page,
  request,
  context,
}) => {
  const f = await setup(page, request, context);
  const added = await f.write("/items", {
    assignNumber: false,
    details: { name: "Unused bracket", part_number: "BB151" },
  });
  await f.write(
    "/items/" + added.itemId,
    { details: { name: "Unused bracket", part_number: "BB125" } },
    "PATCH",
  );
  const step = await f.write("/items/" + added.itemId + "/steps", {
    title: "Fit the bracket",
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Actions for Unused bracket", exact: true })
    .click();
  const action = page.getByRole("menuitem", {
    name: "Delete part",
    exact: true,
  });
  await expect(action).toHaveAttribute("aria-disabled", "false");
  await action.click();
  const dialog = page.getByRole("dialog", {
    name: "Permanently delete placement",
    exact: true,
  });
  await expect(dialog).toContainText("BB125 - Unused bracket");
  await expect(dialog).toContainText("last placement");
  await expect(dialog).toContainText("1 history entry");
  await expect(dialog).toContainText("its assembly instructions");
  await dialog
    .getByRole("button", { name: "Delete part", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("group", { name: "Project page view", exact: true }),
  ).toBeVisible();
  const state = await f.state();
  expect(state.items.some((i) => i.id === added.itemId)).toBe(false);
  expect(state.items.some((i) => i.id === f.itemId)).toBe(true);
  expect(state.steps.some((s) => s.id === step.stepId)).toBe(false);
  expect(state.steps.some((s) => s.id === f.first)).toBe(true);
});

for (const width of [390, 1440])
  test(
    "Delete removes an instruction with its exclusive photo and nested entry at " +
      width,
    async ({ page, request, context }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      const f = await setup(page, request, context),
        w = f.work;
      await w.getByRole("button", { name: "Detailed", exact: true }).click();
      const step = w.locator('[data-wi-step="' + f.second + '"]');
      await step
        .getByRole("button", { name: "Edit step", exact: true })
        .click();
      const editor = page.getByRole("dialog", {
        name: "Edit step",
        exact: true,
      });
      await editor.getByLabel("Add photos", { exact: true }).setInputFiles({
        name: "exclusive.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      await expect(editor.getByRole("alert")).toContainText("Photos uploaded");
      await editor
        .getByRole("button", { name: "Save step", exact: true })
        .click();
      await expect(editor).not.toBeVisible();
      await step
        .getByRole("button", { name: "Add entry", exact: true })
        .click();
      const entry = page.getByRole("dialog", {
        name: "Add entry",
        exact: true,
      });
      await entry.getByLabel("Title", { exact: true }).fill("Contained entry");
      await entry
        .getByLabel("Checklist Note", { exact: true })
        .fill("Contained note");
      await entry
        .getByRole("button", { name: "Save entry", exact: true })
        .click();
      await expect(entry).not.toBeVisible();
      const before = await f.state(),
        photo = before.files.find((p) => p.name === "exclusive.png");
      expect(photo).toBeTruthy();
      await w
        .getByRole("button", { name: "Show instruction Inspect", exact: true })
        .click({ button: "right" });
      const action = page.getByRole("menuitem", {
        name: "Delete step",
        exact: true,
      });
      await expect(action).toHaveAttribute("aria-disabled", "false");
      await action.click();
      const confirm = page.getByRole("dialog", {
        name: "Permanently delete step",
        exact: true,
      });
      await expect(confirm).toContainText(
        "nested entries and attached photos/files",
      );
      const deleteButton = confirm.getByRole("button", {
        name: "Delete step",
        exact: true,
      });
      await expect(deleteButton).toHaveClass(/ui-button--danger/);
      await expect(deleteButton).not.toHaveClass(/ui-button--primary/);
      await expect(deleteButton).toHaveCSS(
        "background-color",
        "rgb(168, 63, 62)",
      );
      await expect(deleteButton).toHaveCSS("color", "rgb(255, 255, 255)");
      await confirm.screenshot({
        path: info.outputPath("delete-confirmation.png"),
      });
      await deleteButton.hover();
      await expect(deleteButton).toHaveCSS(
        "background-color",
        "rgb(136, 33, 42)",
      );
      await confirm
        .getByRole("button", { name: "Delete step", exact: true })
        .click();
      await expect(confirm).not.toBeVisible();
      await expect(
        w.getByRole("button", {
          name: "Show instruction Inspect",
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(
        w.getByRole("button", { name: "Show instruction Solder", exact: true }),
      ).toBeVisible();
      const after = await f.state();
      expect(after.files.some((p) => p.id === photo.id)).toBe(false);
      expect(after.records.some((r) => r.title === "Contained entry")).toBe(
        false,
      );
      expect(after.records.some((r) => r.title === "Continuity")).toBe(true);
      expect(
        (await context.request.get(f.base + "/files/" + photo.id)).status(),
      ).toBe(404);
    },
  );

for (const width of [390, 1440]) {
  test(
    "Delete checks only after opening, supports cancel and retries a failed check at " +
      width,
    async ({ page, request, context }) => {
      await page.setViewportSize({ width, height: 1000 });
      const f = await setup(page, request, context);
      await f.work
        .getByRole("button", { name: "Detailed", exact: true })
        .click();
      let calls = 0,
        release;
      const pending = new Promise((resolve) => (release = resolve));
      await page.route(
        "**/steps/" + f.second + "/delete-preview",
        async (route) => {
          calls++;
          if (calls === 1) {
            await pending;
            await route.continue();
          } else if (calls === 2) await route.abort();
          else await route.continue();
        },
      );
      const open = async () => {
        await page
          .getByRole("button", {
            name: "Show instruction Inspect",
            exact: true,
          })
          .click({ button: "right" });
        const action = page.getByRole("menuitem", {
          name: "Delete step",
          exact: true,
        });
        await expect(action).toHaveAttribute("aria-disabled", "false");
        return action;
      };
      const action = await open();
      expect(calls).toBe(0);
      await action.click();
      const dialog = page.getByRole("dialog", {
        name: "Permanently delete step",
        exact: true,
      });
      const confirm = dialog.getByRole("button", {
        name: "Delete step",
        exact: true,
      });
      await expect(
        dialog.getByRole("progressbar", {
          name: "Checking linked items…",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Checking…", exact: true }),
      ).toBeDisabled();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      release();
      await expect(dialog).not.toBeVisible();
      expect((await f.state()).steps.some((s) => s.id === f.second)).toBe(true);
      await (await open()).click();
      await expect(dialog).toContainText("Cannot check linked items right now");
      await expect(
        dialog.getByRole("button", { name: "Delete unavailable", exact: true }),
      ).toBeDisabled();
      await dialog
        .getByRole("button", { name: "Retry check", exact: true })
        .click();
      await expect(confirm).toBeEnabled();
      await expect(confirm).not.toHaveClass(/ui-button--unavailable/);
      await expect(confirm).toHaveCSS("background-color", "rgb(168, 63, 62)");
      await expect(dialog.getByRole("progressbar")).toBeHidden();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      expect((await f.state()).steps.some((s) => s.id === f.second)).toBe(true);
    },
  );
}

for (const width of [390, 1440]) {
  test(
    "shared progress stays visible during settings save and clears after failure/retry at " +
      width,
    async ({ page, request, context }) => {
      await page.setViewportSize({ width, height: 1000 });
      await setup(page, request, context);
      await page.goto("/website-settings.html");
      const save = page.getByRole("button", {
        name: "Save settings",
        exact: true,
      });
      await expect(save).toBeVisible();
      let release,
        writes = 0;
      const pending = new Promise((resolve) => (release = resolve));
      await page.route("**/api/project-engine/settings", async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        writes++;
        if (writes === 1) {
          await pending;
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Temporary save failure" }),
          });
        }
        return route.continue();
      });
      await save.click();
      const progress = page.getByRole("progressbar", {
        name: "Saving settings…",
        exact: true,
      });
      await expect(progress).toBeVisible();
      await expect(progress.locator("..")).toHaveClass(/ui-activity/);
      await expect(save).toBeDisabled();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(progress).toHaveCSS("appearance", "none");
      release();
      await expect(progress).toBeHidden();
      await expect(
        page.getByText("Temporary save failure", { exact: true }),
      ).toBeVisible();
      await save.click();
      await expect(
        page.getByText("Website settings saved.", { exact: true }),
      ).toBeVisible();
      await expect(progress).toBeHidden();
      expect(writes).toBe(2);
    },
  );
}

for (const width of [390, 1440]) {
  test(
    "Checklist fits short work and scrolls long work at " + width,
    async ({ page, request, context }) => {
      await page.setViewportSize({ width, height: 900 });
      const f = await setup(page, request, context);
      const pane = f.work.locator(".wi-checklist-pane");
      await expect(pane).toBeVisible();
      const short = await pane.evaluate((element) => ({
        height: element.clientHeight,
        content: element.scrollHeight,
        blank:
          element.getBoundingClientRect().bottom -
          element.lastElementChild.getBoundingClientRect().bottom,
      }));
      expect(short.height).toBe(short.content);
      expect(short.blank).toBeLessThan(2);
      for (let n = 0; n < 14; n++)
        await f.write("/items/" + f.itemId + "/steps", {
          title: "Inspection " + (n + 1),
          body: "Verify the alignment of the board.",
        });
      await page.reload();
      const disclosure = f.work.locator(":scope > summary");
      await expect(disclosure).toBeVisible();
      if (!(await f.work.evaluate((element) => element.open)))
        await disclosure.click();
      await expect(pane.locator(".wi-checklist-step")).toHaveCount(16);
      const long = await pane.evaluate((element) => ({
        height: element.clientHeight,
        content: element.scrollHeight,
      }));
      expect(long.height).toBe(width === 390 ? 540 : 585);
      expect(long.content).toBeGreaterThan(long.height);
      await pane.locator(".wi-checklist-title").last().click();
      await expect(f.work.locator(".wi-list")).toBeVisible();
      await expect(f.work.locator(".wi-instruction-pane")).toHaveCSS(
        "height",
        long.height + "px",
      );
    },
  );
}
