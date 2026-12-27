import { expect, test } from "@playwright/test";
import { openDetails } from "./browser-section-helpers.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });

async function setup({ request, context, baseURL }, simple) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  const write = async (
    path,
    data,
    expectedRevision = null,
    method = "POST",
  ) => {
    const response = await context.request.fetch(path, {
      method,
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const settings = "/api/project-engine/settings";
  const prefs = await read(settings);
  const library = "/api/project-engine/library";
  const part = await write(library, {
    details: { name: "Bracket", fields: { supply: "made" } },
  });
  const base = "/api/project-engine/projects/" + part.projectId;
  const path = base + "/items/" + part.itemId;
  const state = () => read(base + "/state");
  const { partId } = (await read(library)).items.find(
    (row) => row.itemId === part.itemId,
  );
  const first = async () =>
    (await state()).items.find((item) => item.id === part.itemId).fields
      .manufacturing.operations[0];
  return {
    read,
    write,
    settings,
    prefs,
    part,
    path,
    state,
    first,
    url: "/project.html?partId=" + partId + "&from=parts",
  };
}

async function saveTime(view, production = false) {
  const sheet = view.getByRole("region", { name: "Manufacturing setup" });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.locator(".mfg-person, .mfg-source, .mfg-task"),
  ).toHaveCount(0);
  await expect(sheet.locator(".mfg-sheet")).not.toContainText(
    /Assigned to|vendor|department|assignee/i,
  );
  const orderNotes = sheet.getByLabel("Work order operation notes", {
    exact: true,
  });
  if (production) await expect(orderNotes).toBeDisabled();
  else
    await expect(sheet.locator(".mfg-sheet")).not.toContainText(/work order/i);
  await button(sheet, "Time & cost").click();
  const machine = sheet.getByLabel("Machine time", { exact: true });
  await machine.fill("15");
  await machine.blur();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await button(sheet, "Done").click();
}

test("Simple mode supports manufacturing notes, time and revisions without jobs or assignments", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL }, true);
  await page.goto(f.url);
  const view = page.locator('[data-section="manufacturing"]');
  await openDetails(view);
  await button(view, "Add operation").click();
  await button(view.locator(".mfg-choices"), "Mill").click();
  await saveTime(view);
  expect(await f.first()).toMatchObject({ title: "Mill", machine: 15 });
  await expect(button(view, "Build 1")).toHaveCount(0);
  await expect(button(view, "Create work order from part")).toHaveCount(0);
  await expect(button(page, "Create work order")).toHaveCount(0);
  await button(view, "Setup instructions").click();
  const steps = view.locator(".setup-instructions");
  await expect(steps).toContainText("Mill");
  await button(steps, "Detailed").click();
  await button(steps, "Add step").click();
  await steps.getByLabel("Title", { exact: true }).fill("Locate the blank");
  await steps.getByLabel("Detailed Note").fill("Use soft jaws.");
  await button(steps, "Save step").click();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );

  const history = page.locator('[data-section="revisions-history"]');
  await openDetails(history);
  await button(history, "Release revision").click();
  const dialog = page.getByRole("dialog", { name: /Release .*Revision A/ });
  await dialog
    .getByLabel("Why", { exact: true })
    .fill("Save the first revision");
  await dialog.getByLabel("Confirm release of revision A").check();
  await button(dialog, "Release revision A").click();
  await expect(dialog).toBeHidden();
  const [release] = (await f.read(f.path + "/releases")).releases;
  await page.goto(f.url + "&release=" + release.releaseId);
  const operation = page.locator('[data-section="release-operation"]');
  await expect(operation).toContainText("Mill");
  await expect(operation).toContainText("Use soft jaws.");
  await expect(operation).not.toContainText(/Reviewer|Assigned to|Work order/i);
});

test("Reusable setup saves an inline step while checkmarks leave production progress alone", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL }, false);
  await page.goto(f.url);
  const view = page.locator('[data-section="manufacturing"]');
  await openDetails(view);
  await button(view, "Add operation").click();
  await button(view.locator(".mfg-choices"), "Mill").click();
  const steps = view.locator(".mfg-operation .setup-instructions");
  const create = button(steps, "Create instructions");
  await expect(create).toHaveClass(/ui-button--primary/);
  await expect(steps.getByRole("button")).toHaveText(["Create instructions"]);
  await create.click();
  const title = steps.getByLabel("Title", { exact: true });
  await expect(title).toBeFocused();
  await title.fill("Discard this step");
  await button(steps, "Cancel").click();
  await expect(steps.getByRole("button")).toHaveText(["Create instructions"]);
  await create.click();
  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await title.fill("Check blank");
  await steps.getByLabel("Checklist Note").fill("Confirm stock width");
  await steps.getByLabel("Detailed Note").fill("Use the calipers.");
  await button(steps, "Save step").click();
  await expect(create).toBeHidden();
  await button(steps, "Detailed").click();
  await button(steps, "Collapse all").click();
  await expect(steps.locator(".wi-step[open]")).toHaveCount(0);
  await button(steps, "Checklist").click();
  await button(steps, "Add step").click();
  await expect(title).toBeFocused();
  await button(steps, "Cancel").click();
  await button(steps, "Checklist").click();
  await expect(steps).toContainText("Confirm stock width");
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.reload();
  await openDetails(view);
  await button(view, "Operation 1, Mill").click();
  await expect(steps).toContainText("Confirm stock width");
  const step = steps.getByLabel("Complete entry: Check blank");
  const original = await f.first();
  expect(original.progress).toBeUndefined();
  expect(original.details[0]).toMatchObject({
    title: "Check blank",
    value: "Use the calipers.",
  });
  await step.check();
  await expect(steps).toContainText("1 / 1 complete");
  expect(await f.first()).toEqual(original);
  await step.uncheck();
  await expect(steps).toContainText("0 / 1 complete");
  expect(await f.first()).toEqual(original);

  // A shop note belongs to the operation even when no steps are required.
  const sheet = view.getByRole("region", { name: "Manufacturing setup" });
  await button(sheet, "Add detail").click();
  await sheet.getByLabel("Add to operation").selectOption("note");
  await sheet.getByLabel("Note", { exact: true }).fill("Stock bin 14");
  await button(sheet.locator("form.mfg-entry"), "Done").click();
  await button(steps, "Detailed").click();
  await button(steps, "Edit step").click();
  await button(steps, "Remove step").click();
  await button(steps, "Confirm removal").click();
  await expect(steps.getByRole("button")).toHaveText(["Create instructions"]);
  await expect(sheet.locator(".mfg-saved-detail")).toContainText(
    "Stock bin 14",
  );
  await expect
    .poll(async () => (await f.first()).details)
    .toEqual([
      expect.objectContaining({ kind: "note", value: "Stock bin 14" }),
    ]);
});

test("Create work order on a part guides setup and releases a specific quantity in view mode", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL }, false);
  await page.goto(f.url);
  const view = page.locator('[data-section="manufacturing"]');
  const create = button(page, "Create work order");
  await create.click();
  await expect(view).toContainText("Add operation to set up manufacturing");
  await button(view, "Add operation").click();
  await button(view.locator(".mfg-choices"), "Mill").click();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await button(
    view.getByRole("region", { name: "Manufacturing setup" }),
    "Done",
  ).click();
  await button(page, "Done editing").click();
  await page.reload();
  await expect(view).toHaveJSProperty("open", false);
  await create.click();
  const quantity = view.getByLabel("Order quantity", { exact: true });
  await expect(button(view, "Build 1")).toHaveCount(0);
  await expect(quantity).toBeFocused();
  await quantity.fill("7");
  await button(view, "Cancel").click();
  await expect(quantity).toHaveCount(0);
  await create.click();
  await quantity.fill("9");
  await button(view, "Release work order").click();
  const dialog = page.locator(".shop-workspace .wo-dialog-host .mfg-workbook");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("WO-1001");
  await expect(page.locator(".mfg-setup-host")).toHaveCount(0);
  await button(dialog, "Done").click();
  await expect(page).toHaveURL(f.url + "&show=manufacturing");
  await expect(view).toHaveJSProperty("open", true);
  await expect(button(page, "Edit page")).toBeVisible();
  await expect(button(view, "Add operation")).toBeHidden();
  const jobs = (await f.read("/api/inventory")).workOrders;
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({ itemId: f.part.itemId, quantity: 9 });
});

test("Solo production keeps existing assignments while saving setup and releasing without inventory", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL }, false);
  const team = await f.read("/api/team");
  const operation = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    assignee: "Ryan",
    assigneeId: team.ownerPersonId,
    department: "Machining",
    details: [],
  };
  await f.write(
    f.path + "/manufacturing",
    {
      occurrenceId: f.part.occurrenceId,
      plan: {
        workOrders: true,
        operations: [operation],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    (await f.state()).project.revision,
    "PATCH",
  );
  await f.write(
    f.settings,
    {
      value: {
        ...f.prefs,
        showTeam: false,
        showProduction: true,
        showPurchasing: false,
        showInventory: false,
        automaticReplenishment: false,
      },
    },
    f.prefs.revision,
    "PATCH",
  );
  await page.goto(f.url);
  const view = page.locator('[data-section="manufacturing"]');
  await openDetails(view);
  await view.getByRole("button", { name: /^Operation \d+, Mill$/ }).click();
  await saveTime(view, true);
  expect(await f.first()).toMatchObject({
    assigneeId: operation.assigneeId,
    department: operation.department,
    machine: 15,
  });
  await button(view, "Create work order from part").click();
  await view.getByLabel("Order quantity", { exact: true }).fill("2");
  await expect(
    view.getByLabel("Track finished parts in inventory"),
  ).toBeHidden();
  await button(view, "Release work order").click();
  const dialog = page.locator(".shop-workspace .wo-dialog-host .mfg-workbook");
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText(
    /Assigned to|Department|Ryan|Machining|inventory/i,
  );
  await dialog
    .locator(".mfg-chain-row .mfg-state input[type=checkbox]")
    .click();
  await expect(dialog).toBeHidden();
  await expect(
    view.getByText("Production history", { exact: false }),
  ).toBeVisible();
  // A one-off prototype uses the very same ledger, without a second form
  // or direct tasks on the part setup.
  await button(page, "Done editing").click();
  await button(view, "Build 1").click();
  await expect(dialog).toContainText("WO-1002");
  const inventory = await f.read("/api/inventory");
  expect(inventory.workOrders.map((job) => job.quantity)).toEqual([2, 1]);
  const prototype = inventory.workOrders[1];
  expect(prototype).toMatchObject({
    stockId: "",
    itemId: f.part.itemId,
    fromParts: true,
    operations: [{ sourceOpId: operation.id, assigneeId: team.ownerPersonId }],
  });
  expect((await f.first()).progress).toBeUndefined();
  await button(dialog, "Done").click();
  await expect(page).toHaveURL(f.url + "&show=manufacturing");
  await expect(button(view, "Open WO-1002")).toBeVisible();
  await expect(button(view, "Build 1")).toHaveCount(0);
});

test("A part without a saved setup starts with a named first operation and can finish without updating defaults", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL }, false);
  await page.goto(f.url);
  await button(page, "Create work order").click();
  await button(page, "Start blank work order").click();
  await page.getByLabel("First operation", { exact: true }).fill("Turn");
  await page.getByLabel("Order quantity", { exact: true }).fill("3");
  await button(page, "Release work order").click();
  const job = page.locator(".wo-dialog-host");
  await expect(job.locator(".wo-facts")).toContainText("Turn");
  await expect(job.locator(".wo-facts")).toContainText("3 pcs");
  await job.getByRole("checkbox", { name: "Turn complete" }).click();
  await button(job, "Complete work order").click();
  await expect(page).toHaveURL(f.url + "&show=manufacturing");
  await button(page, "Create work order").click();
  await expect(button(page, "Start blank work order")).toBeVisible();
});
