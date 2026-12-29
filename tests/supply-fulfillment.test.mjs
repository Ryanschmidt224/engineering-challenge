import { progressSchedule } from "../assets/order-progress-model.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, today, dueDate } from "./helpers/sales.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { finishDate } from "../assets/quote-model.js";
import { randomUUID as id } from "node:crypto";
import { automaticBatches, forecastLines } from "../assets/sales-forecast.js";
async function createShop(
  t,
  { parentStock = 0, pins = 1, batch = 3, shared = false } = {},
) {
  const f = await fixture(t);
  const { api, write, call } = f;
  const oldTeam = await call("/api/team");
  const team = await call("/api/team", {
    action: "add",
    kind: "vendors",
    name: "Fixture Shop",
    expectedRevision: oldTeam.revision,
  });
  const personId = team.ownerPersonId;
  const ctx = await destination(f, { id: f.ownerId }, "CL");
  const add = async (name, part_number, qty, parentId = null) => {
    const obj = ok(
      await ctx.call("/items", "POST", {
        assignNumber: false,
        parentId,
        details: {
          name,
          part_number,
          is_assembly: !parentId,
          fields: { supply: parentId ? "purchased" : "made" },
        },
        build: { quantity: qty },
      }),
    );
    return { ...obj, name, part_number };
  };
  const assembly = await add("Pivot clamp", "CL001", 1);
  const pin = await add("Pivot pin", "CL101", 2, assembly.occurrenceId);
  const plate = await add("Base plate", "CL102", 1, assembly.occurrenceId);
  const spacer = await add("Spacer", "CL103", 1, assembly.occurrenceId);
  const second = shared && (await add("Pivot latch", "CL002", 1));
  if (second) {
    ok(
      await ctx.call("/items/" + pin.itemId + "/placements", "POST", {
        parentId: second.occurrenceId,
        build: { quantity: 2 },
      }),
    );
  }
  for (const product of [assembly, second].filter(Boolean)) {
    const operation = {
      id: id(),
      title: "Assemble and verify",
      assignee: team.people.find((p) => p.id === personId).name,
      assigneeId: personId,
      source: "in-house",
      details: [
        {
          id: id(),
          kind: "procedure",
          value:
            "Fit spacer, press both pins flush with plate. Verify free pivot travel.",
        },
      ],
      timing: { standard: 2, p1: 1, p2: 1 },
    };
    const path = "/items/" + product.itemId;
    ok(
      await ctx.call(path + "/manufacturing", "PATCH", {
        occurrenceId: product.occurrenceId,
        plan: {
          workOrders: true,
          operations: [operation],
          builds: [],
          quantity: null,
          rate: 75,
        },
      }),
    );
    const { releaseId } = ok(
      await ctx.call(path + "/releases", "POST", {
        occurrenceId: product.occurrenceId,
        fileIds: [],
        whatChanged: "First build",
        whyChanged: "Synthetic production trial",
      }),
    );
    ok(
      await ctx.call(path + "/approvals", "POST", {
        releaseId,
        opId: operation.id,
        status: "unchanged",
        participantId: personId,
      }),
    );
  }
  // Enable Parts-only mode as in the repository's migration tests. Otherwise
  // the legacy project would itself introduce an extra build requirement.
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_parts_owners(owner_id,migrated_at,report) VALUES(?,?,?)",
    )
    .run(f.ownerId, new Date().toISOString(), "{}");
  const current = await ctx.state();
  const track = async (row, initialQuantity, reorderQty = 0, leadDays = 0) => {
    row.partId = current.libraryItems.find(
      (x) => x.itemId === row.itemId,
    ).partId;
    const { itemId } = await write({
      action: "saveItem",
      item: {
        partId: row.partId,
        sku: row.part_number,
        name: row.name,
        unit: "pcs",
        initialQuantity,
        reorderQty,
        sellCents: 25000,
        leadDays,
      },
    });
    row.stockId = itemId;
  };
  await api();
  await track(pin, pins, 0, 7);
  await track(plate, 10, 0, 4);
  await track(spacer, 10, 0, 3);
  await track(assembly, parentStock, batch, 2);
  if (second) await track(second, 0, 0, 2);
  await write({
    action: "setManufacturingOwner",
    partId: assembly.partId,
    personId,
  });
  const quote = async (quantity, product = assembly, priority = "standard") => {
    const data = await f.draft({
      lines: [{ kind: "stock", stockId: product.stockId, quantity, priority }],
      priority,
    });
    const q = data.quotes.find((x) => x.id === data.quoteId);
    return q;
  };
  const accept = async (q) => {
    await write({ action: "sendQuote", quoteId: q.id, date: today });
    await write({
      action: "acceptQuote",
      quoteId: q.id,
      date: today,
      reference: "PO-" + q.number,
    });
    const { lineNo, ready, fromStock } = q.lines[0];
    const result = await write({
      action: "convertQuote",
      quoteId: q.id,
      lines: [
        { lineNo, reviewedReady: ready, reviewedStock: fromStock, dueDate },
      ],
    });
    return result.customerOrders.find((x) => x.quoteId === q.id);
  };
  const order = async (quantity, days = 7) => {
    const { orderId } = await write({
      action: "saveOrder",
      order: {
        vendorId: team.addedId,
        buyerId: personId,
        expectedDate: finishDate(today, days),
        lines: [{ stockId: pin.stockId, quantity, unitCents: 200 }],
      },
    });
    const placed = await write({ action: "place", orderId });
    const lineId = placed.orders.find((x) => x.id === orderId).lines[0].id;

    return async (amount) =>
      write({
        action: "receive",
        orderId,
        lines: [{ lineId, quantity: amount }],
      });
  };
  const plan = async () =>
    (await api(undefined, 200, undefined, "?view=planning")).planning.find(
      (r) => r.stockId === pin.stockId,
    );
  const progress = async (sale) => {
    const { tree } = await api(
      undefined,
      200,
      undefined,
      "?view=quote&customerOrder=" + sale.id,
    );
    return progressSchedule(tree, today);
  };
  const release = async (quantity, sale) =>
    write({
      action: "releaseWorkOrder",
      partId: assembly.partId,
      projectRevision: ctx.revision(),
      quantity,
      ...(sale && {
        schedule: {
          customerOrderId: sale.id,
          priority: "standard",
          buildReason: "customer",
        },
      }),
    });
  return {
    api,
    assembly,
    second,
    ctx,
    pin,
    quote,
    accept,
    plan,
    progress,
    release,
    order,
  };
}

test("planning keeps released pin quantities through draft edits and converts them to job demand only once", async (t) => {
  const { ctx, pin, quote, accept, plan, release, order } = await createShop(
    t,
    { pins: 2, batch: 0 },
  );
  ok(
    await ctx.call("/occurrences/" + pin.occurrenceId, "PATCH", {
      build: { quantity: 1 },
    }),
  );
  const q = await quote(2);
  assert.equal(q.lines[0].days, 9);
  await accept(q);
  const before = await plan();
  assert.deepEqual([before.projectDemand, before.shortage], [4, 2]);
  const receive = await order(before.shortage);
  await receive(2);
  await release(2);
  const after = await plan();
  assert.deepEqual(
    [after.projectDemand, after.required, after.shortage],
    [0, 4, 0],
  );
});

test("estimates and confirmation show the automatic three-piece lot and reserve six pins after receipt", async (t) => {
  const { api, assembly, quote, accept, plan, progress, order } =
    await createShop(t, { pins: 4 });
  const q = await quote(2);
  assert.equal(q.lines[0].days, 9);
  const { tree } = await api(
    undefined,
    200,
    undefined,
    "?view=quote&stock=" + assembly.stockId,
  );
  const estimates = forecastLines(
    q.lines,
    new Map([[assembly.stockId, tree]]),
    today,
  );
  const batches = automaticBatches(estimates, (await api()).items);
  assert.deepEqual(
    batches.map((b) => [b.quantity, b.shortage, b.surplus]),
    [[3, 2, 1]],
  );
  const sale = await accept(q);
  assert.equal((await progress(sale)).days, 9);
  const before = await plan();
  assert.deepEqual([before.projectDemand, before.shortage], [6, 2]);
  const receive = await order(before.shortage);
  assert.equal((await plan()).shortage, 0);
  const partial = await receive(1);
  assert.equal(partial.workOrders.length, 0);
  const full = await receive(1);
  assert.deepEqual(
    full.workOrders.map((j) => j.quantity),
    [3],
  );
  assert.equal((await plan()).required, 6);
});

test("an earlier customer claims the only set of components before and after work release", async (t) => {
  const { quote, accept, progress, release } = await createShop(t, {
    pins: 2,
    batch: 0,
  });
  const first = await accept(await quote(1));
  const q = await quote(1);
  assert.equal(q.lines[0].days, 9);
  const second = await accept(q);
  assert.equal((await progress(first)).days, 2);
  assert.equal((await progress(second)).days, 9);
  await release(1, first);
  assert.equal((await progress(second)).days, 9);
});

test("ordering the exact five-pin shortage unblocks automatic release", async (t) => {
  const { quote, accept, plan, order } = await createShop(t);
  await accept(await quote(2));
  const before = await plan();
  assert.equal(before.shortage, 5);
  const receive = await order(before.shortage);
  const received = await receive(5);
  assert.deepEqual(
    received.workOrders.map((j) => j.quantity),
    [3],
  );
  const after = await plan();
  assert.deepEqual(
    [after.projectDemand, after.required, after.shortage],
    [0, 6, 0],
  );
});

test("a stock sale is ready now even when the automatic replacement lot is blocked", async (t) => {
  const { quote, accept, plan, progress } = await createShop(t, {
    parentStock: 1,
  });
  const q = await quote(1);
  assert.equal(q.lines[0].days, 0);
  const sale = await accept(q);
  assert.equal((await progress(sale)).days, 0);
  assert.equal((await plan()).shortage, 5);
});

test("a clamp and a latch compete for the same purchased pins before either work order exists", async (t) => {
  const { quote, accept, progress, release, second } = await createShop(t, {
    pins: 2,
    batch: 0,
    shared: true,
  });
  const clamp = await accept(await quote(1));
  const offer = await quote(1, second);
  const latch = await accept(offer);
  const before = [
    offer.lines[0].days,
    (await progress(clamp)).days,
    (await progress(latch)).days,
  ];
  await release(1, clamp);
  const after = await progress(latch);
  assert.deepEqual(
    [
      ...before,
      after.days,
      after.list.find((r) => r.item.sku === "CL101").short,
    ],
    [9, 2, 9, 9, 2],
  );
});

test("a purchase already needed by a different assembly cannot shorten a second promise", async (t) => {
  const { quote, accept, progress, order, second } = await createShop(t, {
    pins: 0,
    batch: 0,
    shared: true,
  });
  const receive = await order(2, 1);
  const first = await accept(await quote(1));
  const offer = await quote(1, second);
  assert.equal(offer.lines[0].days, 9);
  const latch = await accept(offer);
  assert.equal((await progress(first)).days, 3);
  assert.equal((await progress(latch)).days, 9);
  await receive(2);
  assert.equal((await progress(first)).days, 2);
  assert.equal((await progress(latch)).days, 9);
});
