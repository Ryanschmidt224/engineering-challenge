import assert from "node:assert/strict";
import { test } from "node:test";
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
