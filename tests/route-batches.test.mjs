import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceBatch,
  editBatch,
  finishBuy,
  startBatch,
  validateActiveBatches,
  validateRouteSources,
} from "../functions/api/route-batches.js";
import { saveTemplate } from "../functions/api/route-templates.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  anodizeStarter,
  newStep,
} from "../assets/manufacturing/template-model.js";
import { engineFixture } from "./helpers/project-engine.mjs";

const uid = () => crypto.randomUUID();
const now = "2026-12-15T13:00:00.000Z";
const invalid = { status: 400 },
  missing = { status: 404 },
  conflict = { status: 409 };
async function fixture(t, customize = () => {}) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const entry = (name) => ({ id: uid(), name, archived: false });
  const team = {
    actorName: "Ryan",
    people: [entry("Ryan"), entry("Wes")],
    vendors: [entry("Shop")],
  };
  const identity = {
    admin: true,
    ownerId: f.owner.id,
    personId: team.people[0].id,
    directory: team,
  };
  const operator = { ...identity, admin: false, personId: team.people[1].id };
  const state = {
    templates: [],
    batches: [],
    orders: [],
    movements: [],
    items: [],
    nextNumber: 1001,
  };
  const template = anodizeStarter();
  template.vendorId = team.vendors[0].id;
  for (const s of template.steps) s.ownerId = team.people[0].id;
  template.steps[1].ownerId = operator.personId;
  template.steps.at(-1).place = "Bin A";
  customize(template, team);
  saveTemplate(state, { template }, team, now);
  const top = await f.add("Assembly", { assembly: true });
  const part = await f.add("Bearing holder", { parent: top.occurrenceId });
  const defaults = {
    projectId: f.projectId,
    itemId: part.itemId,
    occurrenceId: part.occurrenceId,
    quantity: 10,
    location: "Mill",
    templateId: template.id,
  };
  async function start(extra = {}, user = identity) {
    const { batchId } = await startBatch(
      f.db,
      user,
      state,
      { ...defaults, ...extra },
      team,
      now,
    );
    return state.batches.find((b) => b.id === batchId);
  }
  function advance(...batches) {
    return advanceBatch(
      state,
      { batchIds: batches.map((b) => b.id) },
      team,
      now,
      identity,
    );
  }
  function act(batch, user = operator) {
    return advanceBatch(
      state,
      { batchIds: [batch.id] },
      { ...team, actorName: "Wes" },
      now,
      user,
    );
  }
  function edit(b, steps) {
    return editBatch(state, { batchId: b.id, steps }, team, now);
  }
  function place(...batches) {
    const { orderId } = applyInventory(
      state,
      {
        action: "saveOrder",
        order: {
          vendorId: team.vendors[0].id,
          buyerId: identity.personId,
          lines: batches.map((b) => ({
            description: b.partName,
            quantity: b.quantity,
            unit: b.unit,
            unitCents: 400,
          })),
        },
      },
      team,
      now,
    );
    const order = state.orders.find((o) => o.id === orderId);
    for (const [i, b] of batches.entries()) {
      order.lines[i].batchId = b.id;
      Object.assign(b, {
        orderId,
        lineId: order.lines[i].id,
        orderNumber: order.number,
      });
    }
    applyInventory(state, { action: "place", orderId }, team, now);
    for (const b of batches) finishBuy(b, order, now, team);
    return order;
  }
  return {
    ...f,
    top,
    part,
    team,
    identity,
    operator,
    state,
    template,
    start,
    advance,
    act,
    place,
    edit,
  };
}

test("batch snapshots a real part and permits assignment overrides only on unfinished steps", async (t) => {
  const { state, start, advance, act, edit, team, template, part, revision } =
    await fixture(t);
  const b = await start({ lot: "01" });
  assert.equal(b.partName, "Bearing holder");
  assert.equal(b.occurrenceId, part.occurrenceId);
  assert.equal(b.sourceRevision, revision());
  assert.equal(b.steps[1].owner, "Wes");
  assert.equal(b.templateName, "Anodize");
  template.steps[1].place = "Z9";
  saveTemplate(state, { template }, team, now);
  assert.equal((await start()).steps[1].place, "Z9");
  assert.equal(b.steps[1].place, "B1 · Packed");
  assert.throws(() => act(b), missing);
  advance(b);
  assert.equal(b.location, "A1 · Milled");
  const adjusted = structuredClone(b.steps);
  adjusted[0].place = "Invalid completed edit";
  adjusted[1].place = "Pack 2";
  adjusted[2].ownerId = team.people[1].id;
  edit(b, adjusted);
  assert.equal(b.steps[0].place, "A1 · Milled");
  assert.equal(b.steps[2].owner, "Wes");
  adjusted[2].ownerId = uid();
  assert.throws(() => edit(b, adjusted), invalid);
  adjusted[1].kind = "stock";
  assert.throws(() => edit(b, adjusted), invalid);
  act(b);
  assert.equal(b.location, "Pack 2");
  assert.equal(b.events[1].actor, "Wes");
  assert.throws(() => advance(b), conflict);
  assert.equal(b.index, 2);
});

test("grouped service PO handoffs split at pickup and only putaway increases stock", async (t) => {
  const { add, start, advance, state, place, team, edit, identity } =
    await fixture(t);
  const mount = await add("Mounting plate");
  const a = await start();
  const b = await start({
    itemId: mount.itemId,
    occurrenceId: mount.occurrenceId,
    quantity: 4,
  });
  assert.throws(() => advance(a, b), conflict);
  for (const batch of [a, b]) {
    advance(batch);
    advance(batch);
  }
  const order = place(a, b);
  assert.equal(order.status, "ordered");
  assert.equal(a.location, "B1 · Packed");
  assert.equal(a.paperwork, "PO with Ryan");
  assert.throws(() => finishBuy(a, order, now, team), conflict);
  advance(a, b);
  assert.equal(a.location, "C1 · Outgoing");
  assert.throws(() => advance(a, a), invalid);
  advance(a, b);
  assert.equal(a.transit, true);
  assert.equal(a.location, "With Ryan · Outbound");
  const changes = structuredClone(a.steps);
  changes[a.index].ownerId = team.people[1].id;
  assert.throws(() => edit(a, changes), conflict);
  advance(a, b);
  assert.equal(a.transit, false);
  assert.equal(a.location, "Shop");
  advance(a, b);
  assert.equal(a.location, "Shop");
  assert.equal(a.paperwork, "Ready for pickup");
  assert.equal(order.receipts.length, 0);
  advance(a);
  assert.equal(order.receipts.length, 0);
  assert.equal(a.transit, true);
  assert.throws(() => advance(a, b), conflict);
  advance(a);
  assert.equal(order.status, "partial");
  assert.equal(order.lines[0].received, 10);
  assert.equal(order.lines[1].received, 0);
  assert.equal(b.location, "Shop");
  assert.equal(a.paperwork, "Ryan · Purchasing");
  assert.equal(a.location, "D1 · Returned");
  assert.equal(state.movements.length, 0);
  advance(a);
  assert.equal(a.location, "D1 · Returned");
  assert.equal(a.paperwork, "Complete");
  advance(a);
  assert.equal(a.location, "E1 · Ready for stock");
  assert.equal(state.items.length, 0);
  advance(a);
  assert.equal(a.location, "Bin A");
  assert.equal(a.completedAt, now);
  assert.equal(a.events.length, 12);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].onHand, 10);
  assert.equal(state.items[0].id, a.stockId);
  assert.equal(state.movements.length, 1);
  assert.throws(() => advance(a), conflict);
  assert.throws(() => edit(a, a.steps), conflict);
  assert.equal(state.items[0].onHand, 10);
  advance(b);
  advance(b);
  assert.equal(order.status, "received");
  assert.equal(order.receipts.length, 2);
  assert.equal(state.movements.length, 1);
  assert.equal(state.orders[0].buyerId, identity.personId);
});

test("a combined return records a single receipt and service-only work does not post stock", async (t) => {
  const { start, advance, place, state } = await fixture(t, (tpl) => {
    tpl.steps = tpl.steps.filter((s) =>
      ["buy", "pickup", "paper"].includes(s.kind),
    );
  });
  const a = await start(),
    b = await start();
  const order = place(a, b);
  advance(a, b);
  advance(a, b);
  advance(a, b);
  assert.equal(order.receipts.length, 1);
  assert.equal(order.receipts[0].lines.length, 2);
  assert.equal(order.status, "received");
  assert.ok(a.completedAt && b.completedAt);
  assert.equal(state.items.length, 0);
  assert.equal(state.movements.length, 0);
});

test("first eligible receipt falls back to paperwork, or the final confirmation when pickup is omitted", async (t) => {
  for (const kinds of [
    ["buy", "paper", "work"],
    ["buy", "work"],
  ]) {
    const { start, advance, place, state } = await fixture(t, (tpl) => {
      tpl.steps = kinds.map((kind) => newStep(kind, kind));
    });
    const b = await start();
    const po = place(b);
    assert.equal(po.status, "ordered");
    advance(b);
    assert.equal(po.status, "received");
    if (!b.completedAt) advance(b);
    assert.equal(po.receipts.length, 1);
    assert.equal(state.movements.length, 0);
  }
});

test("putaway reuses the project's inventory source and refuses duplicate posts", async (t) => {
  const { start, advance, state, team, edit } = await fixture(t, (tpl) => {
    tpl.steps = [newStep("Put away", "stock")];
  });
  const b = await start();
  assert.throws(() => advance(b), conflict);
  edit(b, [{ ...b.steps[0], place: "F4" }]);
  advance(b);
  const c = await start({ quantity: 3 });
  edit(c, [{ ...c.steps[0], place: "F4" }]);
  advance(c);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].onHand, 13);
  assert.deepEqual(
    state.movements.map((m) => m.delta),
    [10, 3],
  );
  assert.match(state.movements[1].reason, /F4/);
  assert.equal(state.items[0].id, c.stockId);
  assert.throws(() => advance(c), conflict);
  assert.equal(state.movements[0].by, team.actorName);
});

test("batch start validates saved operations and excludes conflicting open work", async (t) => {
  const { call, part, start, state, advance } = await fixture(t, (tpl) => {
    tpl.steps = [newStep("Done")];
  });
  const ops = [
    { id: uid(), source: "in-house", title: "Mill", details: [] },
    {
      id: uid(),
      source: "outside",
      title: "Anodize",
      details: [],
      partCost: 4.5,
    },
  ];
  const response = await call(
    "/items/" + part.itemId + "/manufacturing",
    "PATCH",
    { plan: { operations: ops, builds: [] }, occurrenceId: part.occurrenceId },
  );
  assert.equal(response.status, 200, JSON.stringify(response.result));
  await assert.rejects(start({ opId: uid() }), conflict);
  await assert.rejects(start({ opId: ops[1].id }), conflict);
  const opId = ops[0].id;
  const b = await start({ opId });
  assert.equal(b.opTitle, "Mill");
  await assert.rejects(start({ opId }), conflict);
  advance(b);
  state.orders.push({
    routeOrder: true,
    status: "draft",
    lines: [{ ...b, batchId: "", received: 0 }],
  });
  await assert.rejects(start({ opId }), conflict);
});

test("invalid sources, stale or foreign assignments, duplicates and archived placements are rejected", async (t) => {
  const { start, operator, identity, top, state, db, template, part } =
    await fixture(t);
  await assert.rejects(start({}, operator), { status: 403 });
  await assert.rejects(start({}, { ...identity, ownerId: "foreign" }), missing);
  await assert.rejects(
    start({ itemId: top.itemId, occurrenceId: top.occurrenceId }),
    conflict,
  );
  await assert.rejects(start({ occurrenceId: uid() }), missing);
  await assert.rejects(start({ vendorId: uid() }), invalid);
  await assert.rejects(start({ steps: template.steps.slice(1) }), invalid);
  for (const quantity of [0, -1, 1.5, Infinity, 1e12, "10"])
    await assert.rejects(start({ quantity }), invalid);
  const b = await start({ lot: "A4" });
  await assert.rejects(start({ lot: "a4" }), conflict);
  const validate = (id = identity) =>
    validateActiveBatches(db, id, state, { batchIds: [b.id] });
  await validate();
  await assert.rejects(validate(operator), missing);
  await assert.rejects(validate({ ...identity, ownerId: "other" }), conflict);
  db.sqlite
    .prepare("UPDATE engine_occurrences SET removed_at='gone' WHERE id=?")
    .run(top.occurrenceId);
  await assert.rejects(validate(), conflict);
  await assert.rejects(start({ itemId: part.itemId }), missing);
});

test("an earlier pickup before buying never consumes the later service receipt", async (t) => {
  const { start, advance, place, state } = await fixture(t, (tpl) => {
    tpl.steps = [
      newStep("Collect raw parts", "pickup", "A1"),
      newStep("File delivery", "paper"),
      newStep("Buy finish", "buy"),
      newStep("Pick up order", "pickup", "B2"),
      newStep("File receipt", "paper"),
    ];
  });
  const b = await start();
  advance(b);
  advance(b);
  advance(b);
  const po = place(b);
  assert.equal(b.events.at(-1).stepId, b.steps[2].id);
  advance(b);
  assert.equal(b.transit, true);
  assert.equal(po.status, "ordered");
  advance(b);
  assert.equal(b.location, "B2");
  assert.equal(po.status, "received");
  assert.equal(b.events.at(-1).stepId, b.steps[3].id);
  advance(b);
  assert.equal(po.receipts.length, 1);
  assert.equal(state.movements.length, 0);
});

test("templates cannot finish at placement or post multiple receipts for one lot", async (t) => {
  const { state, start } = await fixture(t);
  for (const kinds of [
    ["buy"],
    ["work", "buy"],
    ["buy", "buy", "paper"],
    ["buy", "deliver"],
    ["buy", "deliver", "ready"],
    ["buy", "stock", "pickup"],
    ["stock", "buy", "pickup"],
    ["stock", "stock"],
  ]) {
    state.templates[0].steps = kinds.map((k) => newStep(k, k));
    await assert.rejects(start(), invalid);
    assert.equal(state.batches.length, 0);
  }
});

test("ignores client progress and rechecks project ownership and revision", async (t) => {
  const { state, start, db, owner, projectId, revision, part } =
    await fixture(t);
  const batch = await start({
    events: [{ title: "Put away" }],
    completedAt: now,
    stockId: "unexpected",
    index: 9,
  });
  assert.equal(batch.index, 0);
  assert.deepEqual(batch.events, []);
  assert.equal(batch.stockId, "");
  assert.equal(batch.completedAt, "");
  const validated = new Map();
  await validateRouteSources(db, owner.id, [batch], validated);
  assert.equal(validated.get(projectId), revision());
  validated.set(projectId, uid());
  await assert.rejects(
    validateRouteSources(db, owner.id, [batch], validated),
    conflict,
  );
  db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.supply','purchased') WHERE id=?",
    )
    .run(part.itemId);
  await assert.rejects(validateRouteSources(db, owner.id, [batch]), conflict);
  assert.equal(state.movements.length, 0);
});
