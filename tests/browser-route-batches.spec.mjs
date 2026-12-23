import { test, expect } from "@playwright/test";
import { anodizeStarter } from "../assets/manufacturing/template-model.js";
import { emptyManufacturing } from "../assets/manufacturing/model.js";

const id = () => crypto.randomUUID();
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function fixture({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (url) => (await context.request.get(url)).json();
  const command = async (url, data, method = "POST") => {
    const response = await context.request.fetch(url, {
      method,
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const settingsUrl = "/api/project-engine/settings";
  const settings = await read(settingsUrl);
  expect(settings.manufacturingBatches).toBe(false);
  await command(
    settingsUrl,
    {
      expectedRevision: settings.revision,
      value: { ...settings, manufacturingBatches: true },
    },
    "PATCH",
  );
  const team = await command("/api/team", {
    expectedRevision: (await read("/api/team")).revision,
    action: "add",
    kind: "vendors",
    name: "ABC Anodizing",
  });
  const template = anodizeStarter();
  template.vendorId = team.vendors[0].id;
  const buyer = team.people.find((x) => x.name === "Ryan");
  for (const s of template.steps) s.ownerId = buyer.id;
  template.steps.at(-1).place = "F04";
  const inventory = async () => read("/api/inventory");
  const update = async (body) =>
    command("/api/inventory", {
      expectedRevision: (await inventory()).revision,
      operationId: id(),
      ...body,
    });
  await update({ action: "saveTemplate", template });
  const projectId = id(),
    base = "/api/project-engine/projects/" + projectId;
  let revision = null;
  const save = async (path, data, method) => {
    const r = await command(
      base + path,
      { expectedRevision: revision, operationId: id(), ...data },
      method,
    );
    revision = r.revision;
    return r;
  };
  await save("", { name: "Finishing" });
  const part = async (label) =>
    save("/items", { details: { name: label, fields: { supply: "made" } } });
  const a = await part("Bearing holder"),
    b = await part("Mounting plate");
  const op = {
    id: id(),
    title: "Anodize",
    source: "outside",
    vendorId: template.vendorId,
    vendor: team.vendors[0].name,
    assigneeId: buyer.id,
    assignee: buyer.name,
    partCost: 4.5,
    details: [],
  };
  const plan = { ...emptyManufacturing(), operations: [op] };
  await save(
    "/items/" + a.itemId + "/manufacturing",
    { plan, occurrenceId: a.occurrenceId },
    "PATCH",
  );
  const lot = await update({
    action: "startBatch",
    projectId,
    itemId: b.itemId,
    occurrenceId: b.occurrenceId,
    templateId: template.id,
    quantity: 4,
    lot: "M-7",
  });
  for (let i = 0; i < 2; i++)
    await update({ action: "advanceBatch", batchIds: [lot.batchId] });
  const url = (item, extra) =>
    "/project.html?" +
    new URLSearchParams({
      project: projectId,
      item: item.itemId,
      occurrence: item.occurrenceId,
      ...extra,
    });
  return { inventory, update, a, b, lot, op, url, template, save };
}
test("linked route keeps physical handoffs separate from paperwork and putaway", async ({
  page,
  context,
  request,
  baseURL,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { inventory, a, b, lot, op, url } = await fixture({
    request,
    context,
    baseURL,
  });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(url(a, { operation: op.id }));
  const view = page.locator('[data-section="manufacturing"]');
  const click = (name) => button(view, name).click();
  const sheet = view.getByRole("region", { name: "Manufacturing setup" });
  await button(sheet, "General").click();
  await click("Start batch from template");
  await expect(view.getByLabel("Linked operation")).toHaveValue(op.id);
  await view.getByLabel("Batch quantity").fill("10");
  await view.getByLabel("Lot number").fill("BH-9");
  await click("Start batch");
  await expect(view.locator(".route-now")).toContainText("Mill & label");
  await click("Confirm on A1");
  await click("Edit route");
  await view.getByLabel("Destination for Clean & package").fill("B1 · Packed");
  await view
    .getByLabel("Assign Clean & package")
    .selectOption({ label: "Wes" });
  await click("Save route");
  await expect(view.locator(".route-now")).toContainText("Wes");
  await click("Operations");
  const row = view.locator(".mfg-operation");
  await expect(row.locator(".mfg-owner")).toHaveText("Wes");
  await expect(
    row.getByRole("checkbox", { name: "Anodize complete" }),
  ).not.toBeChecked();
  await expect(row.locator(".mfg-timeline")).toHaveCount(0);
  const open = async () => {
    await view
      .getByRole("button", { name: /^Operation \d+, Anodize$/ })
      .click();
    await button(sheet, "General").click();
  };
  await open();
  await expect(sheet.locator(".mfg-task")).toHaveAttribute(
    "href",
    /tasks\.html/,
  );
  const timeline = sheet.locator(".mfg-timeline");
  const current = timeline.locator('[aria-current="step"]');
  await expect(current).toContainText("Wes");
  await expect(current).toContainText("Clean & package");
  await expect(timeline.locator('[data-phase="done"]')).toHaveCount(1);
  await expect(timeline).toContainText("A1");
  await click("Hide step list");
  await expect(current).toBeHidden();
  await click("Show step list");
  await sheet.screenshot({ path: testInfo.outputPath("progress.png") });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(current).toBeVisible();
    const steps = timeline.locator("[data-phase]");
    await expect(steps).toHaveCount(10);
    const tops = await steps.evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().top),
    );
    for (let i = 1; i < tops.length; i++)
      expect(tops[i]).toBeGreaterThan(tops[i - 1]);
    expect(
      await timeline.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1440, height: 1050 });
  await button(sheet, "Close").click();
  await click("Production records");
  await view.locator(".mfg-history > summary").click();
  await expect(view.locator(".mfg-finished")).toContainText("Mill & label");
  await click("Batches");
  await view.screenshot({ path: testInfo.outputPath("batch-steps.png") });
  await click("Confirm on B1");
  await click("Create PO");
  await view.getByLabel(/Include .*Mounting plate/).check();
  await view.getByLabel(/Mounting plate.*unit price/).fill("8.25");
  await click("Review PO");
  await click("Place order");
  await expect(view.locator(".route-group")).toContainText("Mounting plate");
  await click("Operations");
  await open();
  const order = (await inventory()).orders[0];
  await expect(sheet.getByRole("link", { name: order.number })).toHaveAttribute(
    "href",
    "/inventory.html?order=" + order.id + "#orders",
  );
  await expect(timeline).toContainText("B1 · Packed");
  await button(sheet, "Open batch").click();
  await click("Confirm on C1");
  await click("Start delivery");
  await click("Confirm delivery");
  await click("Vendor says ready");
  await expect(view.locator(".route-summary")).toContainText("ABC Anodizing");
  await view
    .locator(".route-group")
    .getByLabel(/Mounting plate/)
    .uncheck();
  await click("Confirm pickup");
  await click("Confirm return");
  await expect(view.locator(".route-summary")).toContainText("D1");
  await expect(view.locator(".route-summary")).toContainText("Purchasing");
  const received = await inventory();
  expect(received.orders[0].status).toBe("partial");
  expect(received.batches.find((x) => x.id === lot.batchId).location).toBe(
    "ABC Anodizing",
  );
  expect(received.items).toHaveLength(0);
  await click("Complete paperwork");
  await expect(view.locator(".route-summary")).toContainText("D1");
  await click("Confirm on E1");
  await expect(view.locator(".route-summary")).toContainText("0 of 10");
  await click("Confirm in F04");
  await expect(view.locator(".route-now")).toContainText("Batch complete");
  await click("History");
  await expect(view.locator(".route-history")).toContainText(
    "Vendor reported ready",
  );
  expect((await inventory()).items[0].onHand).toBe(10);
  await click("Operations");
  await expect(
    row.getByRole("checkbox", { name: "Anodize complete" }),
  ).toBeChecked();
  await expect(row).not.toHaveAttribute("aria-current", "step");
  await open();
  await expect(sheet.locator(".mfg-task")).toHaveText("Completed");
  await expect(timeline).toContainText("Batch complete");
  await expect(timeline.locator('[data-phase="done"]')).toHaveCount(10);
  await button(sheet, "Close").click();
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto(url(b, { batch: lot.batchId }));
  await expect(button(view, "Confirm pickup")).toBeVisible();
  await expect(view.locator(".route-group")).toHaveCount(0);
  await view.screenshot({
    path: testInfo.outputPath("batch-pickup-mobile.png"),
  });
  expect(
    await view.evaluate((parent) => parent.scrollWidth - parent.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("a part-only batch respects read mode and recovers from a concurrent handoff", async ({
  page,
  context,
  request,
  baseURL,
}, testInfo) => {
  const { inventory, update, a, url } = await fixture({
    request,
    context,
    baseURL,
  });
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto(url(a));
  const view = page.locator('[data-section="manufacturing"]');
  await button(page, "Done editing").click();
  await view.locator(":scope > summary").click();
  await button(view, "Batches").click();
  await expect(view.getByText(/Use Edit page to start/)).toBeVisible();
  await expect(button(view, "Start batch")).toBeHidden();
  await button(page, "Edit page").click();
  await expect(view.getByLabel("Linked operation")).toHaveValue("");
  await view.getByLabel("Lot number").fill("BH-12");
  await expect(view.getByLabel("Batch quantity")).toHaveValue("1");
  await view.screenshot({
    path: testInfo.outputPath("batch-start-mobile.png"),
  });
  expect(
    await view.evaluate((parent) => parent.scrollWidth - parent.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button(view, "Start batch").click();
  await expect(view.locator(".route-now")).toContainText("Mill & label");
  const batch = (await inventory()).batches.find((b) => b.lot === "BH-12");
  expect(batch.opId).toBe("");
  await button(view, "Edit route").click();
  await view.getByLabel("Destination for Mill & label").fill("Old shelf");
  await update({ action: "advanceBatch", batchIds: [batch.id] });
  await button(view, "Save route").click();
  await button(view.locator(".route-error"), "Refresh").click();
  await expect(view.locator(".route-now")).toContainText("Clean & package");
  await expect(view.locator(".route-summary")).toContainText("A1");
  await button(page, "Done editing").click();
  await expect(button(view, "Edit route")).toBeHidden();
  await expect(button(view, "Confirm on B1")).toBeHidden();
  await button(view, "History").click();
  await expect(view.locator(".route-history")).toContainText("Mill & label");
});

test("a newer release pauses an active batch until its own decision", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { inventory, save, b, lot, url } = await fixture({
    request,
    context,
    baseURL,
  });
  await save("/items/" + b.itemId + "/releases", {
    occurrenceId: b.occurrenceId,
    whatChanged: "Moved bolt holes",
    whyChanged: "Clearance",
    fileIds: [],
  });
  await page.goto(url(b, { batch: lot.batchId }));
  const view = page.locator('[data-section="manufacturing"]');
  await expect(view.locator(".wo-decision")).toContainText("Moved bolt holes");
  await expect(button(view, "Create PO")).toBeHidden();
  await button(view, "Record decision").click();
  await view.getByLabel("Work decision").selectOption("continue");
  await view
    .getByLabel("Decision reason")
    .fill("Existing lot is for the first prototype.");
  await button(view, "Save decision").click();
  await expect(button(view, "Create PO")).toBeVisible();
  const batch = (await inventory()).batches.find(
    (row) => row.id === lot.batchId,
  );
  expect(batch.revisionDecisions.at(-1).decision).toBe("continue");
  expect(batch.index).toBe(2);
});
