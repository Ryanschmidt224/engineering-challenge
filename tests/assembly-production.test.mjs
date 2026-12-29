import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRouting } from "../functions/api/assembly-routing.js";
import { specsFor } from "../assets/manufacturing/spec-model.js";
import { traceAssemblies } from "../assets/assembly-genealogy.js";
import { projectDemand } from "../functions/api/project-demand.js";
import { listsKey } from "../functions/api/part-migration-store.js";
import { fixture } from "./helpers/sales.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";

const id = () => crypto.randomUUID();
const operation = (title, days) => ({
  id: id(),
  title,
  source: "in-house",
  details: [],
  timing: { standard: days },
});
const plan = (operations) => ({
  workOrders: true,
  operations,
  builds: [],
  rate: 75,
  quantity: null,
});

test("selection preserves shop sequence and work instructions without inheriting progress or approvals", () => {
  const first = operation("Inspect", 1),
    alternate = operation("Face", 2),
    last = operation("Verify", 1);
  first.details.push({
    id: id(),
    kind: "procedure",
    value: "Use fixture F12.",
  });
  first.progress = { stage: "completed" };
  last.specs = specsFor("Anodize");
  last.specs.verified = {
    by: "Inspector",
    version: "1",
    at: new Date().toISOString(),
  };
  const setup = {
    ...plan([first, alternate, last]),
    builds: [{ good: 2 }],
    previousRun: [first],
  };
  const selected = buildRouting(setup, [last.id, first.id]);
  assert.deepEqual(
    selected.operations.map((op) => op.title),
    ["Inspect", "Verify"],
  );
  assert.equal(selected.operations[0].details[0].value, "Use fixture F12.");
  assert.equal(selected.operations[0].progress, undefined);
  assert.equal(selected.operations[1].specs.verified, undefined);
  assert.equal(setup.operations[2].specs.verified.by, "Inspector");
  assert.equal(selected.previousRun, undefined);
  assert.deepEqual(selected.builds, []);
  assert.equal(buildRouting(setup, []), undefined);
  assert.throws(() => buildRouting(setup, [first.id, id()]), /setup changed/);
});

async function shop(t, pair = false) {
  const f = await fixture(t);
  const owner = { id: f.ownerId };
  const ctx = await destination(f, owner);
  const { projectId, call } = ctx;
  const add = async (name, part_number, parentId) =>
    ok(
      await call("/items", "POST", {
        assignNumber: false,
        parentId,
        details: {
          name,
          part_number,
          is_assembly: !parentId,
          fields: { supply: parentId ? "purchased" : "made" },
        },
        build: { quantity: 1 },
      }),
    );
  const master = await add("Actuator", "AC100", null);
  const short = await add("Short rod", "RD100", master.occurrenceId);
  const long = await add("Long rod", "RD250", master.occurrenceId);
  const common = operation("Assemble", 1),
    testLong = operation("Long stroke inspection", 3);
  const { fileId } = await upload(
    { ...f, ...ctx, owner },
    "Inspection.pdf",
    "%PDF-1.7\r\n% Trial\n%%EOF\r\n",
    "support",
    { contentType: "application/pdf" },
  );
  ok(
    await call("/media", "POST", {
      role: "drawing",
      itemId: master.itemId,
      fileId,
    }),
  );
  testLong.specs = specsFor("Anodize");
  testLong.specs.fields.find((field) => field.type === "document").value =
    testLong.specs.drawingId = fileId;
  const path = "/items/" + master.itemId;
  const savePlan = async (operations) =>
    ok(
      await call(path + "/manufacturing", "PATCH", {
        occurrenceId: master.occurrenceId,
        plan: plan(operations),
      }),
    );
  await savePlan([common, testLong]);
  let parent;
  const positions = [];
  if (pair) {
    parent = await add("Positioner", "PT300", null);
    for (const quantity of [2, 1])
      positions.push(
        ok(
          await ctx.use({
            sourceProjectId: projectId,
            sourceItemId: master.itemId,
            sourceOccurrenceId: master.occurrenceId,
            parentId: parent.occurrenceId,
            build: { quantity },
          }),
        ),
      );
  }
  const builds = [short, long].map(({ occurrenceId }, i) => ({
    id: id(),
    name: i ? "250 mm" : "100 mm",
    number: i ? "AC100-02" : "AC100-01",
    components: [{ occurrenceId, quantity: i + 1 }],
    operationIds: i ? [common.id, testLong.id] : [common.id],
  }));
  const { config } = ok(
    await call(path + "/assembly-configurations", "POST", {
      occurrenceId: master.occurrenceId,
      config: {
        rootId: master.occurrenceId,
        groups: [
          {
            name: "Stroke",
            mode: "one",
            occurrenceIds: [short.occurrenceId, long.occurrenceId],
          },
        ],
        blocked: [],
        builds,
        defaultId: builds[0].id,
      },
    }),
  );
  const [small, large] = config.builds;
  const state = await ctx.state();
  const byItem = (part) =>
    state.libraryItems.find(
      (row) => row.projectId === projectId && row.itemId === part.itemId,
    );
  const fresh = await f.api();
  const track = async (part, initialQuantity, status, reorderQty = 0) => {
    const row = byItem(part);
    const result = await f.write(
      {
        action: "saveItem",
        item: {
          sku: row.part_number,
          name: row.name,
          unit: "pcs",
          initialQuantity,
          reorderQty,
          partId: row.partId,
          sellCents: 180000,
        },
      },
      status,
    );
    return result.itemId;
  };
  return {
    f,
    ctx,
    state,
    master,
    small,
    large,
    short,
    long,
    fileId,
    common,
    testLong,
    track,
    byItem,
    savePlan,
    personId: fresh.team.ownerPersonId,
    parent,
    positions,
  };
}

const release = (part) => ({
  occurrenceId: part.rootId || part.occurrenceId,
  fileIds: [],
  whatChanged: "Initial variant",
  whyChanged: "Build trial units.",
});

async function releaseLong(ctx, large, common, testLong, personId) {
  const path = "/items/" + large.itemId;
  const { releaseId } = ok(
    await ctx.call(path + "/releases", "POST", release(large)),
  );
  for (const op of [common, testLong])
    ok(
      await ctx.call(path + "/approvals", "POST", {
        releaseId,
        opId: op.id,
        status: "unchanged",
        participantId: personId,
      }),
    );
  return releaseId;
}

test("master options cannot be released, quoted or stocked as one physical assembly", async (t) => {
  const { f, ctx, master, track, byItem } = await shop(t);
  assert.deepEqual(await projectDemand(f.db, f.ownerId, f.read()), []);
  const partId = byItem(master).partId;
  const result = await ctx.call(
    "/items/" + master.itemId + "/releases",
    "POST",
    release(master),
  );
  assert.equal(result.status, 409);
  assert.match(result.result.error, /numbered configuration/);
  await track(master, 0, 409);
  await f.write(
    {
      action: "releaseWorkOrder",
      partId,
      projectRevision: ctx.revision(),
      quantity: 1,
    },
    409,
  );
  await f.api(undefined, 409, undefined, "?view=quote&partId=" + partId);
  assert.equal(f.read().workOrders.length, 0);
});

test("numbered builds forecast and reserve only their own stock, route and selected components", async (t) => {
  const {
    f,
    ctx,
    small,
    large,
    short,
    long,
    fileId,
    common,
    testLong,
    track,
    byItem,
    savePlan,
    state,
    personId,
  } = await shop(t);
  const drawings = (part) =>
    state.media
      .filter(
        (m) => m.item_id === part.itemId && m.active && m.role === "drawing",
      )
      .map((m) => m.file_id);
  assert.deepEqual(drawings(small), []);
  assert.deepEqual(drawings(large), [fileId]);
  const rod1 = await track(short, 9),
    rod2 = await track(long, 8);
  const stock1 = await track(small, 3),
    stock2 = await track(large, 0);
  const releaseId = await releaseLong(ctx, large, common, testLong, personId);
  // A later master route edit must leave the signed operation set intact.
  await savePlan([common]);
  const {
    quotes: [q],
  } = await f.draft({
    lines: [stock1, stock2].map((stockId) => ({
      kind: "stock",
      stockId,
      quantity: 2,
    })),
  });
  assert.deepEqual(
    q.lines.map((row) => [row.sku, row.fromStock, row.days]),
    [
      ["AC100-01", 2, 0],
      ["AC100-02", 0, 4],
    ],
  );
  const result = await f.write({
    action: "releaseWorkOrder",
    partId: byItem(large).partId,
    projectRevision: ctx.revision(),
    quantity: 2,
  });
  const job = result.workOrders.find((row) => row.id === result.workOrderId);
  assert.equal(job.stockId, stock2);
  assert.equal(job.releaseId, releaseId);
  assert.equal(job.assembly.build.buildId, large.id);
  assert.deepEqual(
    job.operations.map((op) => op.title),
    ["Assemble", "Long stroke inspection"],
  );
  assert.deepEqual(
    job.assembly.components.map((c) => [c.stockId, c.required]),
    [[rod2, 4]],
  );
  assert.equal(result.items.find((i) => i.id === rod1).reserved, 0);
  assert.equal(result.items.find((i) => i.id === rod2).reserved, 4);
  assert.deepEqual(traceAssemblies([job], "AC100"), [job]);
});

test("collection options use the numbered build's finished stock and route without recreating its choices", async (t) => {
  const { f, byItem, small, large, short, long, track } = await shop(t);
  await track(short, 8);
  await track(long, 8);
  const options = [await track(small, 3), await track(large, 0)];
  const collections = [
    {
      id: "axes",
      name: "Actuators",
      description: "",
      partIds: [small, large].map((part) => byItem(part).partId),
    },
  ];
  await f.env.PHOTOS.put(
    listsKey(f.ownerId),
    JSON.stringify({ collections, pinned: [], commonStock: [] }),
  );
  const {
    configurations: [{ id, revision }],
  } = await f.write({
    action: "saveConfiguration",
    configuration: {
      number: "C0342",
      name: "Drive",
      kind: "Assembly",
      baseCents: 120000,
      batch: 1,
      days: { standard: 1 },
      groups: [
        {
          name: "Stroke",
          collectionId: "axes",
          mode: "one",
          options: options.map((stockId) => ({
            stockId,
            quantity: 1,
            deltaCents: 0,
          })),
        },
      ],
      blocked: [],
      presets: [],
    },
  });
  const {
    quotes: [q],
  } = await f.draft({
    lines: options.map((stockId) => ({
      kind: "configured",
      quantity: 1,
      configuration: { id, revision, selection: [stockId] },
    })),
  });
  assert.deepEqual(
    q.lines.map((l) => [l.configuration.parts[0].sku, l.days]),
    [
      ["AC100-01", 1],
      ["AC100-02", 5],
    ],
  );
});

test("only a real stock shortfall creates demand from a published assembly definition", async (t) => {
  const { f, track, large, long, small, byItem } = await shop(t);
  await track(small, 3);
  const stockId = await track(large, 0);
  assert.deepEqual(await projectDemand(f.db, f.ownerId, f.read()), []);
  const state = await f.write({
    action: "recordCustomerOrder",
    stockId,
    quantity: 2,
    source: "internal",
    name: "Shop",
    reference: "Trial",
  });
  const demand = await projectDemand(f.db, f.ownerId, state);
  assert.deepEqual(
    demand.map((d) => [d.partId, d.quantity, d.stockDemand]),
    [[byItem(long).partId, 4, true]],
  );
});

test("automatic reorder lots reserve the issued configuration and leave alternatives untouched", async (t) => {
  const {
    f,
    ctx,
    small,
    large,
    short,
    long,
    common,
    testLong,
    track,
    byItem,
    personId,
  } = await shop(t);
  await releaseLong(ctx, large, common, testLong, personId);
  const shortId = await track(short, 10);
  const longId = await track(long, 10);
  await track(small, 10);
  const stockId = await track(large, 0, 200, 2);
  await f.write({
    action: "setManufacturingOwner",
    partId: byItem(large).partId,
    personId,
  });
  const state = await f.write({
    action: "recordCustomerOrder",
    stockId,
    quantity: 3,
    source: "internal",
    name: "Shop",
    reference: "Trial",
  });
  assert.equal(state.workOrders.length, 2);
  for (const job of state.workOrders) {
    assert.equal(job.stockId, stockId);
    assert.equal(job.assembly.build.buildId, large.id);
    assert.deepEqual(
      job.assembly.components.map((c) => [c.stockId, c.required]),
      [[longId, 4]],
    );
  }
  assert.equal(state.items.find((i) => i.id === shortId).reserved, 0);
  assert.equal(state.items.find((i) => i.id === longId).reserved, 8);
});

test("a parent release requires a choice at each position and freezes both choices for production", async (t) => {
  const { f, ctx, small, large, parent, positions, track, byItem, personId } =
    await shop(t, true);
  const path = "/items/" + parent.itemId;
  const op = operation("Mount actuators", 1);
  ok(
    await ctx.call(path + "/manufacturing", "PATCH", {
      occurrenceId: parent.occurrenceId,
      plan: plan([op]),
    }),
  );
  const set = async (at, part) =>
    ok(
      await ctx.call("/switch-part", "POST", {
        itemId: at.itemId,
        occurrenceId: at.occurrenceId,
        sourceProjectId: ctx.projectId,
        sourceItemId: part.itemId,
        sourceOccurrenceId: part.rootId,
        sourceRevision: 1,
      }),
    );
  await set(positions[0], small);
  const blocked = await ctx.call(path + "/releases", "POST", release(parent));
  assert.equal(blocked.status, 409);
  assert.match(blocked.result.error, /numbered configuration/);
  const second = await set(positions[1], large);
  const { releaseId } = ok(
    await ctx.call(path + "/releases", "POST", release(parent)),
  );
  ok(
    await ctx.call(path + "/approvals", "POST", {
      releaseId,
      opId: op.id,
      status: "unchanged",
      participantId: personId,
    }),
  );
  // A draft can change while the floor still builds the released machine.
  await set(second, small);
  const a = await track(small, 3),
    b = await track(large, 3);
  await track(parent, 0);
  const state = await f.write({
    action: "releaseWorkOrder",
    partId: byItem(parent).partId,
    projectRevision: ctx.revision(),
    quantity: 1,
  });
  assert.deepEqual(
    state.workOrders[0].assembly.components.map((c) => [c.stockId, c.required]),
    [
      [a, 2],
      [b, 1],
    ],
  );
});

test("a released sale cannot promise earlier serials, including orders converted before release fields existed", async (t) => {
  const { f, ctx, small, short, track, byItem, personId, common } =
    await shop(t);
  const material = await track(short, 3);
  const stockId = await track(small, 0);
  const path = "/items/" + small.itemId;
  const change = async (note) => {
    const { releaseId } = ok(
      await ctx.call(path + "/releases", "POST", {
        ...release(small),
        whatChanged: note,
      }),
    );
    ok(
      await ctx.call(path + "/approvals", "POST", {
        releaseId,
        opId: common.id,
        status: "unchanged",
        participantId: personId,
      }),
    );
    return releaseId;
  };
  const A = await change("First design");
  const first = await f.write({
    action: "releaseWorkOrder",
    partId: byItem(small).partId,
    projectRevision: ctx.revision(),
    quantity: 1,
  });
  const job = first.workOrders.find((w) => w.id === first.workOrderId);
  assert.equal(job.releaseId, A);
  const refs = { workOrderId: job.id, opId: job.operations[0].id };
  await f.write({ action: "editWorkOrder", ...refs, assigneeId: personId });
  await f.write({
    action: "advanceWorkOrder",
    ...refs,
    transition: "issue",
    inputs: [{ stockId: material, lot: "ROD-1" }],
  });
  await f.write({
    action: "advanceWorkOrder",
    ...refs,
    transition: "complete",
    good: 1,
    trace: { serials: ["UNIT-A"], inspection: "pass" },
  });
  const B = await change("Revised travel");
  const { tree } = await f.api(
    null,
    200,
    undefined,
    "?view=quote&stock=" + stockId,
  );
  assert.deepEqual([tree.onHand, tree.available, tree.incompatible], [1, 0, 1]);
  const {
    quoteId,
    quotes: [
      {
        lines: [line],
      },
    ],
  } = await f.draft({ lines: [{ kind: "stock", stockId, quantity: 1 }] });
  assert.equal(line.releaseId, B);
  assert.deepEqual([line.fromStock, line.days], [0, 1]);
  await f.approve(quoteId);
  const {
    customerOrderId,
    customerOrders: [sale],
  } = await f.write({
    action: "convertQuote",
    quoteId,
    lines: [
      {
        lineNo: 1,
        reviewedReady: line.ready,
        reviewedStock: 0,
        dueDate: line.ready,
      },
    ],
  });
  assert.equal(sale.releaseId, B);
  // Emulate a saved open order from before the sales line was copied.
  // Both the lightweight and full ledger must still consult the signed quote.
  f.db.sqlite
    .prepare(
      "UPDATE inventory_routes SET payload=json_remove(payload,'$.releaseId','$.partRevision') WHERE owner_id=? AND id=?",
    )
    .run(f.ownerId, customerOrderId);
  const brief = await f.api(null, 200, undefined, "?view=stock");
  assert.equal(brief.items.find((i) => i.id === stockId).reserved, 0);
  const full = await f.api();
  assert.equal(full.customerOrders[0].releaseId, B);
  await f.write(
    { action: "fulfillCustomerOrder", customerOrderId, quantity: 1 },
    409,
  );
  assert.equal(f.read().invoices.length, 0);
  assert.equal(f.read().items.find((i) => i.id === stockId).onHand, 1);
});
