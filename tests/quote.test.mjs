import assert from "node:assert/strict";
import { test } from "node:test";
import {
  beforeWorkdays,
  progressSchedule,
} from "../assets/order-progress-model.js";
import { forecast, finishDate } from "../assets/quote-model.js";
import { quoteSnapshot } from "../functions/api/quote.js";
import { engineFixture } from "./helpers/project-engine.mjs";
import { ok } from "./helpers/project-destination.mjs";

const monday = "2026-12-07";
const shop = (title, days = 1) => ({
  title,
  source: "in-house",
  timing: { standard: days },
  details: [],
  id: crypto.randomUUID(),
});
const heat = () => ({
  title: "Heat treat",
  source: "outside",
  timing: { p1Fee: 90, p2Fee: 45 },
  details: [],
  id: crypto.randomUUID(),
});

test("A1 nets each level once and expediting changes the controlling branch", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const parts = {};
  const counts = {
    A1: 2,
    A1a: 2,
    A1b: 7,
    A1c: 0,
    Pin: 4,
    Housing: 0,
    Plate: 0,
    Bearing: 0,
    Screw: 7,
    Seal: 15,
  };
  const routes = {
    A1: [shop("Assemble")],
    A1a: [shop("Assemble")],
    A1b: [shop("Assemble")],
    A1c: [shop("Assemble")],
    Pin: [shop("Turn"), heat(), shop("Grind and inspect")],
    Housing: [shop("Mill", 2)],
    Plate: [shop("Mill", 2)],
  };
  async function add(name, parent, quantity = 1) {
    const where = parts[parent]?.occurrenceId;
    if (parts[name]) {
      ok(
        await f.call("/items/" + parts[name].itemId + "/placements", "POST", {
          parentId: where,
          build: { quantity },
        }),
      );
      return;
    }
    const part = (parts[name] = await f.add(name, {
      assembly: name.startsWith("A1"),
      parent: where || null,
      quantity,
      fields: { supply: routes[name] ? "made" : "purchased" },
    }));
    if (routes[name])
      ok(
        await f.call("/items/" + part.itemId + "/manufacturing", "PATCH", {
          occurrenceId: part.occurrenceId,
          plan: {
            workOrders: true,
            operations: routes[name],
            builds: [],
            quantity: null,
            rate: null,
          },
        }),
      );
  }
  await add("A1");
  for (const [sub, parts] of Object.entries({
    A1a: { Plate: 1, Bearing: 1, Screw: 4 },
    A1b: { Screw: 2 },
    A1c: { Pin: 2, Housing: 1, Screw: 2, Seal: 1 },
  })) {
    await add(sub, "A1");
    for (const [name, qty] of Object.entries(parts)) await add(name, sub, qty);
  }
  const { libraryItems } = ok(await f.call("/state"));
  const items = Object.entries(counts).map(([id, onHand]) => ({
    id,
    unit: "pcs",
    onHand,
    sku: id,
    name: id,
    projectId: f.projectId,
    itemId: parts[id].itemId,
    productionOccurrenceId: parts[id].occurrenceId,
    partId: libraryItems.find((x) => x.itemId === parts[id].itemId).partId,
    made: !!routes[id],
    purchased: !routes[id],
  }));
  const po = (stockId, days, quantity) => ({
    number: "PO-" + stockId,
    status: "ordered",
    expectedDate: finishDate(monday, days),
    lines: [{ stockId, quantity, received: 0 }],
  });
  const state = {
    items,
    revision: 7,
    workOrders: [],
    plannedOrders: [],
    orders: [po("Screw", 3, 10), po("Bearing", 7, 1)],
    reorderMaterials: [],
    customerOrders: [
      {
        source: "customer",
        stockId: "A1",
        quantity: 1,
        cancelled: 0,
        fulfilled: 0,
        sequence: 1,
        id: "sale",
        reference: "Customer A",
      },
    ],
  };
  const before = structuredClone(state);
  const view = (stock) =>
    quoteSnapshot(
      f.db,
      { ownerId: f.owner.id },
      state,
      new URLSearchParams({ stock }),
    );
  const { tree, impact } = await view("A1");
  assert.equal(impact.orders[0].reference, "Customer A");
  assert.equal(tree.available, 1);
  const run = (quantity = 4, priority = "standard") =>
    forecast(tree, quantity, priority, monday);
  const std = run();
  const byId = (id) => std.list.find((r) => r.item.key === id);
  assert.equal(
    std.days,
    19,
    JSON.stringify(
      std.list.map((r) => [r.item.key, r.need, r.lot, r.problem, r.finish]),
    ),
  );
  assert.equal(byId("Screw").need, 10);
  assert.equal(byId("Screw").lot, 0);
  assert.equal(byId("Screw").arrivals[0].used, 3);
  assert.deepEqual(
    ["A1", "A1a", "A1b", "A1c", "Pin"].map((id) => byId(id).lot),
    [3, 1, 0, 3, 2],
  );
  assert.deepEqual(
    std.path.map((r) => r.item.key),
    ["A1", "A1c", "Pin"],
  );
  assert.equal(std.limit.step.title, "Heat treat");
  const p2 = run(4, "p2"),
    p1 = run(4, "p1");
  assert.deepEqual([p2.days, p2.fees, p1.days, p1.fees], [13, 45, 9, 90]);
  assert.equal(p1.limit.receipt.number, "PO-Bearing");
  assert.equal(run(4, "filler").days, null);
  assert.equal(run(1).days, 0);
  assert.equal(run(3).days, 4);
  const pin = await view("Pin");
  assert.deepEqual(pin.impact.parents.map((p) => p.name).sort(), ["A1", "A1c"]);
  assert.deepEqual(state, before);

  // Confirming a four-piece sale must give the same bottleneck as the quote.
  // The one reserved assembly and the three outstanding pieces must not be
  // added a second time to demand for the downstream components.
  const sale = {
    ...state.customerOrders[0],
    id: "new-sale",
    reference: "Customer B",
    sequence: 2,
    quantity: 4,
    priority: "p2",
    dueDate: "2026-12-25",
  };
  const ledger = { ...state, customerOrders: [...state.customerOrders, sale] };
  const live = async () => {
    const { tree } = await quoteSnapshot(
      f.db,
      { ownerId: f.owner.id },
      ledger,
      new URLSearchParams({ customerOrder: sale.id }),
    );
    return progressSchedule(tree, monday);
  };
  const result = await live();
  assert.equal(result.top.item.reserved, 1);
  assert.equal(result.top.item.gap, 3);
  assert.equal(result.days, 13);
  assert.equal(result.limit.step.title, "Heat treat");
  assert.equal(
    result.list.find((r) => r.item.key === "A1c").needBy,
    "2026-12-24",
  );
  assert.equal(
    result.list.find((r) => r.item.key === "Pin").needBy,
    "2026-12-23",
  );
  assert.equal(result.list.find((r) => r.item.key === "Screw").need, 10);
  sale.priority = "p1";
  assert.equal((await live()).limit.receipt.number, "PO-Bearing");
  ledger.workOrders.push({
    id: "issued",
    number: "WO-3",
    stockId: "A1",
    customerOrderId: sale.id,
    quantity: 3,
    priority: "p2",
    operations: [
      { ...shop("Rough"), progress: { stage: "completed" } },
      shop("Inspect", 2),
    ],
    materials: [
      { stockId: "A1a", required: 3, consumed: 1, reserved: 1, unit: "pcs" },
    ],
  });
  const running = await live();
  assert.equal(running.top.inputs.length, 1);
  const batch = running.top.inputs[0].row;
  assert.equal(batch.item.jobId, "issued");
  assert.equal(batch.item.covered, 3);
  assert.equal(batch.inputs[0].need, 1);
  assert.equal(batch.inputs[0].row.lot, 0);
  assert.equal(batch.steps.length, 1);
  assert.equal(batch.steps[0].title, "Inspect");
  assert.equal(running.days, 2);
  ledger.workOrders.length = 0;
  assert.deepEqual(state, before);

  // Two plans should not both promise the same incoming bearing.
  const output = items.find((i) => i.id === "A1a");
  state.plannedOrders = ["first", "second"].map((id) => ({
    id,
    number: id,
    recordType: "plannedWorkOrder",
    stockId: output.id,
    projectId: f.projectId,
    itemId: output.itemId,
    occurrenceId: output.productionOccurrenceId,
    quantity: 1,
    priority: "standard",
    buildReason: "stock",
    materials: [{ stockId: "Bearing", required: 1, unit: "pcs" }],
  }));
  async function planDate(plan) {
    const view = await quoteSnapshot(
      f.db,
      { ownerId: f.owner.id },
      state,
      new URLSearchParams({ plan }),
    );
    return forecast(view.tree, 1, "standard", monday).days;
  }
  assert.equal(await planDate("first"), 8);
  assert.equal(await planDate("second"), null);
});

test("existing promises, placed service orders and missing dates control lead time", () => {
  const part = {
    key: "part",
    available: 0,
    unit: "pcs",
    purchase: true,
    leadDays: 4,
    backlog: 2,
    orderMultiple: 5,
    children: [],
    receipts: [{ number: "PO-2", quantity: 3, expected: "2026-12-11" }],
  };
  const run = (tree, qty = 3) => forecast(tree, qty, "p1", monday);
  assert.equal(run(part).top.lot, 5);
  assert.equal(run(part).days, 4);
  part.receipts[0].expected = "";
  assert.equal(run(part).days, null);
  part.receipts[0].expected = "2026-12-01";
  assert.equal(run(part).days, null);
  const job = {
    key: "j",
    job: "job",
    qty: 3,
    available: 10,
    children: [],
    operations: [
      { ...shop("Turn"), stage: "completed" },
      { ...heat(), purchase: "PO", expected: "2026-12-18" },
      shop("Grind"),
    ],
  };
  const result = run(job);
  assert.equal(result.days, 10);
  assert.equal(result.fees, 0);
  assert.equal(result.top.steps.length, 2);
  assert.equal(finishDate("2026-12-12", 1), "2026-12-14");
  assert.equal(finishDate("2026-12-13", 5), "2026-12-18");
});

test("the critical path names the receipt allocated to that parent", () => {
  const fast = {
    key: "input",
    unit: "pcs",
    children: [],
    available: 0,
    purchase: true,
    leadDays: 20,
    receipts: [
      { number: "Arrival", quantity: 1, expected: finishDate(monday, 11) },
    ],
  };
  const branch = (key, days) => ({
    key,
    children: [{ per: 1, item: fast }],
    operations: [shop(key, days)],
  });
  const assembly = {
    key: "A",
    children: [
      { per: 1, item: branch("C", 1) },
      { per: 1, item: branch("B", 11) },
    ],
    operations: [shop("Assemble")],
  };
  const estimate = forecast(assembly, 1, "standard", monday);
  assert.equal(estimate.days, 23);
  assert.equal(estimate.limit.receipt.number, "Arrival");
  assert.equal(estimate.path[1].item.key, "B");
  fast.receipts[0].expected = finishDate(monday, 1);
  assembly.children[1].item.operations = [shop("Polish", 30)];
  const changed = forecast(assembly, 1, "standard", monday);
  assert.equal(changed.days, 32);
  assert.equal(changed.limit.step.title, "Polish");
});

test("a positive fractional input cannot disappear at ledger precision", () => {
  const input = {
    key: "wire",
    unit: "m",
    children: [],
    purchase: true,
    leadDays: 20,
  };
  const tree = {
    key: "part",
    unit: "m",
    children: [{ per: 0.0001, item: input }],
    operations: [shop("Trim")],
  };
  assert.equal(forecast(tree, 0.1, "standard", monday).days, 21);
});

test("back scheduling uses weekdays, and an unknown duration cannot create a due date", () => {
  assert.equal(beforeWorkdays("2026-12-27", 0), "2026-12-25");
  assert.equal(beforeWorkdays("2026-12-28", 6), "2026-12-18");
  assert.equal(beforeWorkdays("2026-12-27", null), "");
});

test("order progress uses only the customer's share of a PO and never re-orders materials reserved for split jobs", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const order = (id, sequence, quantity) => ({
    id,
    sequence,
    stockId: "A1",
    quantity,
    source: "customer",
    fulfilled: 0,
    cancelled: 0,
    reference: id,
  });
  const state = {
    items: [
      {
        id: "A1",
        name: "Output",
        unit: "pcs",
        onHand: 0,
        purchased: true,
        leadDays: 10,
      },
      { id: "part", name: "Input", unit: "pcs", onHand: 3, purchased: true },
    ],
    revision: "snapshot",
    workOrders: [],
    plannedOrders: [],
    reorderMaterials: [],
    customerOrders: [
      order("later", 3, 5),
      order("first", 1, 2),
      order("second", 2, 4),
    ],
    orders: [
      {
        number: "PO-1",
        status: "ordered",
        expectedDate: "2026-12-08",
        lines: [{ stockId: "A1", quantity: 5, received: 0 }],
      },
    ],
  };
  const progress = async (id) =>
    progressSchedule(
      (
        await quoteSnapshot(
          f.db,
          { ownerId: f.owner.id },
          state,
          new URLSearchParams({ customerOrder: id }),
        )
      ).tree,
      monday,
    );
  let second = await progress("second");
  assert.equal(second.top.inputs[0].row.arrivals[0].used, 3);
  assert.equal(second.top.inputs[0].row.lot, 1);
  assert.equal((await progress("later")).top.inputs[0].row.lot, 5);
  state.workOrders = [1, 2].map((n) => ({
    id: "work" + n,
    number: "WO-" + n,
    customerOrderId: "second",
    stockId: "A1",
    quantity: n + 1,
    operations: [shop("Assembly", 2)],
    materials: [
      { stockId: "part", required: n, consumed: 0, reserved: n, unit: "pcs" },
    ],
  }));
  second = await progress("second");
  assert.equal(second.days, 2);
  assert.equal(second.top.inputs.length, 2);
  assert.equal(second.list.filter((row) => row.item.held).length, 2);
  for (const row of second.list.filter((row) => row.item.held))
    assert.equal(row.lot, 0);
  assert.equal(
    second.top.inputs.reduce((n, e) => n + e.row.item.covered, 0),
    4,
  );
  assert.equal(
    second.top.inputs.reduce((n, e) => n + e.row.lot, 0),
    5,
  );
  await assert.rejects(progress("missing"), { status: 404 });
});
