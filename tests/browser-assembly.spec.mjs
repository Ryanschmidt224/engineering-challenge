import { shopDate } from "../assets/order-schedule.js";
import { finishDate } from "../assets/quote-model.js";
import { expect, test } from "@playwright/test";

const id = () => crypto.randomUUID();
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function fixture(
  { context, request, baseURL },
  nested = false,
  withSetup = true,
) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  async function call(
    path,
    data,
    method = data ? "POST" : "GET",
    status = 200,
  ) {
    const response = await api.fetch(path, {
      method,
      ...(data && {
        data: { operationId: id(), ...data },
        headers: { origin: baseURL },
      }),
    });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  }
  const project = id(),
    base = "/api/project-engine/projects/" + project;
  let revision = null;
  async function write(path, data, method) {
    const result = await call(
      base + path,
      { ...data, expectedRevision: revision },
      method,
    );
    revision = result.revision;
    return result;
  }
  await write("", { name: "Assembly production" });
  const add = (name, part_number, parent, quantity, assembly = false) =>
    write("/items", {
      assignNumber: false,
      details: {
        name,
        part_number,
        ...(assembly
          ? { is_assembly: true }
          : { fields: { supply: "purchased" } }),
      },
      ...(parent && { parentId: parent.occurrenceId }),
      build: { quantity },
    });
  const outer = nested && (await add("Stage", "ST001", null, 1, true));
  const drive = await add("Drive", "ST002", outer, 3, true);
  const pin = await add("Pin", "ST101", drive, 2);
  for (const part of withSetup ? [drive, outer].filter(Boolean) : []) {
    await write(
      "/items/" + part.itemId + "/manufacturing",
      {
        occurrenceId: part.occurrenceId,
        plan: {
          workOrders: true,
          builds: [],
          rate: null,
          quantity: null,
          operations: [
            {
              id: id(),
              title: "Assemble",
              source: "in-house",
              assignee: "Ryan",
              details: [],
            },
          ],
        },
      },
      "PATCH",
    );
  }
  const read = () => call("/api/inventory");
  const post = async (action, data, status = 200) =>
    call(
      "/api/inventory",
      { action, expectedRevision: (await read()).revision, ...data },
      "POST",
      status,
    );
  const { itemId: stockId } = await post("saveItem", {
    item: {
      projectId: project,
      itemId: pin.itemId,
      name: "Pin",
      sku: "ST101",
      unit: "pcs",
      location: "Bin 8",
      initialQuantity: 12,
    },
  });
  const release = (part, quantity, status) =>
    post(
      "releaseWorkOrder",
      {
        projectId: project,
        projectRevision: revision,
        itemId: part.itemId,
        occurrenceId: part.occurrenceId,
        quantity,
      },
      status,
    );
  const url =
    "/project.html?" +
    new URLSearchParams({
      project,
      item: drive.itemId,
      occurrence: drive.occurrenceId,
    });
  return { drive, outer, post, call, read, release, stockId, url };
}

test("an assembly work order reserves the BOM, records the actual lot in My Work and receives only accepted units", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ context, request, baseURL });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(f.url);
  const view = page.locator('[data-section="manufacturing"]');
  await expect(view).toBeAttached();
  if ((await view.getAttribute("open")) === null)
    await view.locator(":scope > summary").click();
  await button(view, "Create work order from part").click();
  await view.getByLabel("Order quantity", { exact: true }).fill("2");
  await button(view, "Release work order").click();
  await expect(
    view.getByRole("region", { name: "Work order WO-1001" }),
  ).toBeVisible();
  const stock = async () =>
    (await f.read()).items.find((s) => s.id === f.stockId);
  expect(await stock()).toMatchObject({
    onHand: 12,
    available: 8,
    reserved: 4,
  });
  const job = (await f.read()).workOrders[0];
  expect(job.assembly.components[0]).toMatchObject({
    partNumber: "ST101",
    required: 4,
  });
  const task = (await f.call("/api/tasks")).tasks.find(
    (row) => row.workOrderId === job.id,
  );
  expect(task.action).toBe("issue");
  expect(task.materials[0]).toMatchObject({
    partNumber: "ST101",
    location: "Bin 8",
    reserved: 4,
  });
  expect(JSON.stringify(task)).not.toContain(f.stockId);
  await page.goto("/tasks.html?workOrder=" + job.id);
  const row = page.locator("li.tasks-row").first();
  await button(row, "Record material use").click();
  const box = page.getByRole("dialog");
  await box.getByLabel("Component lot · ST101").fill("BATCH-704");
  await button(box, "Issue components").click();
  await expect(box).toHaveCount(0);
  expect(await stock()).toMatchObject({ onHand: 8, reserved: 0, available: 8 });
  if (
    (await row.locator(".tasks-summary").getAttribute("aria-expanded")) !==
    "true"
  )
    await row.locator(".tasks-summary").click();
  await button(row, "Complete").click();
  await box.getByLabel("Good quantity").fill("1");
  await box.getByLabel("Finished serials").fill("D-088");
  await box.getByLabel("Inspection", { exact: true }).selectOption("pass");
  await box.getByLabel("Functional test").selectOption("pass");
  await box.getByLabel("Firmware version").fill("v2.5");
  await box.screenshot({ path: info.outputPath("assembly-inspection.png") });
  await button(box, "Complete").click();
  await expect(box).toHaveCount(0);
  const saved = await f.read();
  expect(saved.items.find((s) => s.id === job.stockId).onHand).toBe(1);
  expect(saved.workOrders[0].trace).toMatchObject({
    serials: ["D-088"],
    firmware: "v2.5",
    inspection: "pass",
    test: "pass",
  });
  expect(
    saved.workOrders[0].materialHistory.some((e) => e.lot === "BATCH-704"),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("issue and finish retries post once, nested assembly recalls find the finished unit and retain service history", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ context, request, baseURL }, true);
  await f.release(f.drive, 7, 409);
  expect((await f.read()).workOrders).toHaveLength(0);
  const build = async (part, quantity, lot, trace) => {
    const { workOrderId } = await f.release(part, quantity);
    const job = (await f.read()).workOrders.find((w) => w.id === workOrderId);
    const act = async (transition, data, status = 200) => {
      const command = {
        operationId: id(),
        action: "advanceWorkOrder",
        workOrderId,
        expectedRevision: (await f.read()).revision,
        opId: job.operations[0].id,
        transition,
        ...data,
      };
      await f.call("/api/tasks", command, "POST", status);
      if (status === 200) await f.call("/api/tasks", command);
    };
    await act("issue", { inputs: [{ lot }] });
    const pass = { inspection: "pass", test: "pass", ...trace };
    await act(
      "complete",
      { good: quantity, trace: { ...pass, inspection: "fail" } },
      409,
    );
    expect(
      (await f.read()).items.find((i) => i.id === job.stockId).onHand,
    ).toBe(0);
    await act("complete", { good: quantity, trace: pass });
    expect(
      (await f.read()).items.find((i) => i.id === job.stockId).onHand,
    ).toBe(quantity);
    return job;
  };
  const inner = await build(f.drive, 3, "SOURCE-902", { lot: "DRIVE-202" });
  const outer = await build(f.outer, 1, "DRIVE-202", { serials: ["UNIT-335"] });
  const ledger = await f.read();
  expect(ledger.items.find((i) => i.id === inner.stockId).onHand).toBe(0);
  expect(ledger.items.find((i) => i.id === f.stockId).onHand).toBe(6);
  await page.goto("/inventory.html?job=" + outer.id + "#manufacturing");
  await page.getByRole("link", { name: "Traceability" }).click();
  const search = page.getByLabel("Search assemblies");
  await search.fill("SOURCE-902");
  const results = page.locator(".shop-panel.assembly-trace");
  await expect(results).toHaveCount(2);
  const unit = results.filter({ hasText: "UNIT-335" });
  await unit.locator(":scope > summary").click();
  await expect(unit).toContainText("DRIVE-202");
  await unit.getByText("Add history", { exact: true }).click();
  await unit.getByLabel("Event type").selectOption("repair");
  await unit.getByLabel("Serial number").selectOption("UNIT-335");
  await unit.getByLabel("History note").fill("Adjusted end play");
  await button(unit, "Save history").click();
  await expect(unit).toContainText("Adjusted end play");
  await page.reload();
  await expect(unit).toContainText("Adjusted end play");
  const finished = await f.read();
  expect(finished.movements).toEqual(ledger.movements);
  expect(
    finished.workOrders.find((w) => w.id === outer.id).assemblyHistory[0],
  ).toMatchObject({ serial: "UNIT-335", kind: "repair" });
  await search.fill("SOURCE-902");
  await unit.locator(":scope > summary").click();
  await page.screenshot({
    path: info.outputPath("assembly-recall.png"),
    fullPage: true,
  });
});

test("Parts starts a new assembly setup and the work order records split component lots and finished serials", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const f = await fixture({ context, request, baseURL }, false, false);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/items.html");
  await page.getByRole("link", { name: "ST002", exact: true }).click();
  const view = page.locator('[data-section="manufacturing"]');
  await expect(view).toBeAttached();
  await page.getByRole("tab", { name: "Manufacturing", exact: true }).click();
  await button(view, "Add operation").click();
  await button(view, "Assembly").click();
  const setup = page.getByRole("region", { name: "Manufacturing setup" });
  await button(setup, "Done").click();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await button(page, "Create work order").click();
  await view.getByLabel("Order quantity", { exact: true }).fill("2");
  await button(view, "Release work order").click();
  const dialog = page.locator(".shop-workspace .wo-dialog-host .mfg-workbook");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Assigned to", { exact: true }).fill("Ry");
  await dialog.getByRole("option", { name: "Ryan", exact: true }).click();
  await expect(dialog.locator(".mfg-owner").first()).toContainText("Ryan");
  await button(dialog, "Issue components in Materials").click();
  await expect(button(dialog, "Edit required")).toHaveCount(0);
  await expect(button(dialog, "Add material")).toHaveCount(0);
  for (const lot of ["R-11231", "R-11232"]) {
    await button(dialog, "Consume").click();
    await dialog.getByLabel("Material quantity").fill("2");
    await dialog.getByLabel("Component lot · ST101").fill(lot);
    await dialog.getByLabel("Certificate · ST101").fill("TD-449");
    await dialog.getByLabel("Vendor · ST101").fill("Top fasteners");
    await button(dialog, "Consume stock").click();
    await expect(dialog).toContainText(lot);
  }
  await button(dialog, "General").click();
  await dialog.getByLabel("Finished serials").fill("AB-10, AB-11");
  await dialog.getByLabel("Inspection", { exact: true }).selectOption("pass");
  await dialog.getByLabel("Functional test").selectOption("pass");
  await dialog.getByLabel("Firmware version").fill("v3.04");
  await dialog
    .locator(".mfg-chain-row .mfg-state input[type=checkbox]")
    .click();
  // Finishing the job navigates back to the part. Wait for that return
  // before starting a second navigation to Traceability.
  await expect(page).toHaveURL(/project\.html\?.*show=manufacturing$/);
  await expect(view).toBeAttached();
  const state = await f.read();
  expect(state.workOrders[0].trace.serials).toEqual(["AB-10", "AB-11"]);
  expect(state.items.find((row) => row.id === f.stockId)).toMatchObject({
    onHand: 8,
    reserved: 0,
  });
  await page.goto("/inventory.html?shop=trace#manufacturing");
  await page
    .getByRole("searchbox", { name: "Search assemblies" })
    .fill("TD-449");
  const record = page.locator(".shop-panel.assembly-trace");
  for (const value of [
    "AB-11",
    "ST101",
    "R-11231",
    "R-11232",
    "Top fasteners",
    "v3.04",
  ])
    await expect(record).toContainText(value);
  await page.setViewportSize({ width: 380, height: 800 });
  await page.screenshot({
    path: info.outputPath("assembly-phone.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(380);
  expect(errors).toEqual([]);
});

test("shipping a specific serial removes it from the picker and links the customer to assembly history", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ context, request, baseURL });
  const { workOrderId } = await f.release(f.drive, 2);
  const job = (await f.read()).workOrders.find((w) => w.id === workOrderId);
  const step = { workOrderId, opId: job.operations[0].id };
  await f.post("advanceWorkOrder", {
    ...step,
    transition: "issue",
    inputs: [{ stockId: f.stockId, lot: "PIN-1" }],
  });
  await f.post("advanceWorkOrder", {
    ...step,
    transition: "complete",
    good: 2,
    trace: { inspection: "pass", serials: ["DR-1", "DR-2"] },
  });
  const { customerOrderId } = await f.post("recordCustomerOrder", {
    source: "customer",
    name: "Bench Works",
    reference: "SALE-25",
    stockId: job.stockId,
    quantity: 2,
  });
  await page.goto(
    "/inventory.html?customerOrder=" + customerOrderId + "#customer-orders",
  );
  const order = page.locator(".customer-entry").filter({ hasText: "SALE-25" });
  await order.getByRole("tab", { name: "Shipping", exact: true }).click();
  await order.getByLabel("Ship qty").fill("1");
  const serial = (name) =>
    order.getByRole("checkbox", { name: "S/N " + name, exact: true });
  await expect(serial("DR-1")).not.toBeChecked();
  await serial("DR-2").check();
  await button(order, "Ship order").click();
  await expect(order.locator("summary")).toContainText("Partial");
  await expect(serial("DR-2")).toHaveCount(0);
  await expect(serial("DR-1")).toBeChecked();
  await expect(order).toContainText("S/N DR-2");
  await page.goto("/inventory.html?job=" + job.id + "#manufacturing");
  await page.getByRole("link", { name: "Traceability" }).click();
  const build = page.locator(".shop-panel.assembly-trace");
  await build.locator(":scope > summary").click();
  await expect(build).toContainText(
    "Shipped · SALE-25 · Bench Works · 1 pcs · S/N DR-2",
  );
});

async function drivePair(api) {
  const f = await fixture(api);
  const { workOrderId } = await f.release(f.drive, 2);
  const job = (await f.read()).workOrders.find((w) => w.id === workOrderId);
  const step = { workOrderId, opId: job.operations[0].id };
  await f.post("advanceWorkOrder", {
    ...step,
    transition: "issue",
    inputs: [{ stockId: f.stockId, lot: "QA-PIN" }],
  });
  await f.post("advanceWorkOrder", {
    ...step,
    transition: "complete",
    good: 2,
    trace: { inspection: "pass", serials: ["D-1", "D-2"] },
  });
  return { ...f, job };
}

test("pack-out failure blocks the affected serial until the same test passes", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { post, read, job } = await drivePair({ context, request, baseURL });
  const { customerOrderId } = await post("recordCustomerOrder", {
    source: "customer",
    name: "Sample shop",
    reference: "QC-55",
    stockId: job.stockId,
    quantity: 2,
  });
  const check = async (result, note) => {
    await page.goto("/inventory.html?shop=trace#manufacturing");
    const card = page.locator(".shop-panel.assembly-trace");
    await card.getByText("Add history", { exact: true }).click();
    await card.getByLabel("Event type").selectOption("test");
    await card.getByLabel("Serial number").selectOption("D-2");
    await card.getByLabel("Check result").selectOption(result);
    await card.getByLabel("History note").fill(note);
    await button(card, "Save history").click();
    await expect(card).toContainText(note);
  };
  const order =
    "/inventory.html?customerOrder=" + customerOrderId + "#customer-orders";
  await check("fail", "Trigger intermittent");
  await page.goto(order);
  const record = page.locator(".customer-entry").filter({ hasText: "QC-55" });
  await expect(record.getByLabel("S/N D-1")).toBeChecked();
  await expect(record.getByLabel("S/N D-2")).toHaveCount(0);
  await check("pass", "Trigger retested");
  await page.goto(order);
  await expect(record.getByLabel("S/N D-2")).toBeChecked();
  expect((await read()).items.find((i) => i.id === job.stockId).onHand).toBe(2);
});

test("a count correction retires only the selected serial", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, job } = await drivePair({ context, request, baseURL });
  await page.goto("/inventory.html?stock=" + job.stockId + "#stock");
  await button(page, "Adjust stock").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Action", { exact: true }).selectOption("Correction");
  await dialog.getByLabel("Counted quantity").fill("1");
  await dialog.getByLabel("S/N D-2").check();
  await dialog.getByLabel("Reason", { exact: true }).fill("Damaged");
  await button(dialog, "Save adjustment").click();
  await expect(dialog).toHaveCount(0);
  const item = (await read()).items.find((i) => i.id === job.stockId);
  expect(item.traceWithdrawals[0].serials).toEqual(["D-2"]);
  expect(item.onHand).toBe(1);
  await button(page, "Adjust stock").click();
  await dialog.getByLabel("Quantity", { exact: true }).fill("1");
  await expect(dialog.getByLabel("S/N D-1")).toBeChecked();
  await expect(dialog.getByLabel("S/N D-2")).toHaveCount(0);
});

test("a configured shipment offers only the passed drive", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { post, read, job, call } = await drivePair({
    context,
    request,
    baseURL,
  });

  const stock = (await read()).items.find((i) => i.id === job.stockId);
  const path = "/api/project-engine/part-organization";
  const organization = await call(path);
  const save = await context.request.put(path, {
    headers: { origin: baseURL },
    data: {
      ...organization,
      collections: [
        {
          id: "motors",
          name: "Drives",
          partIds: [stock.partId],
          description: "",
        },
      ],
    },
  });
  expect(save.ok(), await save.text()).toBe(true);
  const configuration = {
    name: "Bench system",
    number: "C010",
    kind: "Assembly",
    baseCents: 500000,
    batch: 2,
    days: { standard: 3, p1: 1, p2: 2, filler: 5 },
    blocked: [],
    presets: [],
    groups: [
      {
        name: "Drive",
        collectionId: "motors",
        mode: "required",
        options: [{ stockId: job.stockId, quantity: 1, deltaCents: 0 }],
      },
    ],
  };
  const {
    configurations: [{ id, revision }],
  } = await post("saveConfiguration", { configuration });
  const date = shopDate(),
    valid = finishDate(date, 30);
  const {
    quoteId,
    quotes: [q],
  } = await post("saveQuote", {
    date,
    quote: {
      customer: "Bench Works",
      valid,
      lines: [
        {
          kind: "configured",
          quantity: 2,
          configuration: { id, revision, selection: [job.stockId] },
        },
      ],
    },
  });
  await post("sendQuote", { quoteId, date });
  await post("acceptQuote", { quoteId, date, reference: "BENCH-2" });
  const { customerOrderId } = await post("convertQuote", {
    quoteId,
    date,
    lines: [
      {
        lineNo: 1,
        dueDate: valid,
        reviewedReady: q.lines[0].ready,
        reviewedStock: q.lines[0].fromStock,
      },
    ],
  });
  await page.goto(
    "/inventory.html?customerOrder=" + customerOrderId + "#customer-orders",
  );
  const row = page.locator(".customer-entry").filter({ hasText: "BENCH-2" });
  const test = async (serial, result) => {
    await row.getByLabel("Test S/N " + serial).check();
    await row.getByLabel("Test result").selectOption(result);
    await button(row, "Record result").click();
  };
  await test("D-2", "fail");
  await expect(row).toContainText("Failed");
  await expect(button(row, "Ship order")).toHaveCount(0);
  await test("D-1", "pass");
  await expect(row).toContainText("1 passed and ready to ship");
  await row.getByRole("tab", { name: "Shipping", exact: true }).click();
  const shipping = row
    .locator("form")
    .filter({ has: button(page, "Ship order") });
  await expect(
    shipping.getByRole("checkbox", { name: /S\/N D-1/ }),
  ).toBeChecked();
  await expect(shipping).not.toContainText("D-2");
  await button(row, "Ship order").click();
  await expect(row).toContainText("Shipped 1");
  const event = (await read()).customerOrders[0].history.at(-1);
  expect(event.tracePicks[0].serials).toEqual(["D-1"]);
});
