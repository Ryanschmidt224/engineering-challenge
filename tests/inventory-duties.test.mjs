import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { TestD1 } from "./helpers/d1.mjs";
import { inventoryDuties } from "../functions/api/inventory-duties.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";

const from = { id: "outgoing", name: "West", aliases: ["Wes"] };
const to = { id: "incoming", name: "Wyatt" };
const owner = "account";
const role = { ownerId: from.id, owner: from.name };
const buyer = { buyerId: from.id, buyer: from.name };
const assignment = { assigneeId: from.id, assignee: from.name };
const current = { id: "step", kind: "work", ...role };
const next = { id: "paper", kind: "paper", ...role };
const check = async (db, plan) => {
  for (const { sql, values } of plan.guards) {
    const row = await db
      .prepare("SELECT (" + sql + ") AS current")
      .bind(...values)
      .first();
    if (!row.current) return false;
  }
  return true;
};

async function setup(t) {
  const db = new TestD1();
  t.after(() => db.close());
  // This scenario uses an existing workspace with all features configured.
  await initializeProjectEngine(db);
  const empty = await inventoryDuties(db, owner, from, to);
  assert.equal(empty.count, 0);
  assert.equal(empty.writes.length, 0);
  assert.ok(await check(db, empty));
  const identity = { ownerId: owner, userId: owner, admin: true };
  await commitInventory(
    db,
    identity,
    {
      action: "saveTemplate",
      expectedRevision: "empty-v1",
      operationId: crypto.randomUUID(),
    },
    () => ({}),
  );
  assert.equal(await check(db, empty), false);
  const records = (kind, id, data, who = owner) =>
    db.sqlite
      .prepare(
        "INSERT INTO " +
          (["templates", "batches"].includes(kind)
            ? "inventory_routes"
            : "inventory_records") +
          "(owner_id,kind,id,payload) VALUES(?,?,?,?)",
      )
      .run(who, kind, id, JSON.stringify({ id, ...data }));
  const read = () => loadInventory(db, owner);
  return { db, records, read };
}

test("a ledger that gains routes while a handoff is prepared requires a fresh plan", async (t) => {
  const { db } = await setup(t);
  db.sqlite.exec("ALTER TABLE inventory_routes RENAME TO old_routes");
  const plan = await inventoryDuties(db, owner, from, to);
  assert.ok(await check(db, plan));
  db.sqlite.exec("ALTER TABLE old_routes RENAME TO inventory_routes");
  assert.equal(await check(db, plan), false);
});

test("an inventory handoff changes active duties in one revision and keeps quantities and historical evidence", async (t) => {
  const { db, records, read } = await setup(t);
  const events = [{ actor: "West", by: "West" }];
  const done = { ...assignment, progress: { stage: "completed", events } };
  records("items", "raw", { buyerId: from.id, onHand: 7, purchaseQty: 3 });
  records("items", "old", { buyerId: from.id, archived: true, onHand: 0 });
  records("orders", "inactive", { ...buyer, status: "received", lines: [] });
  records("orders", "open", {
    ...buyer,
    status: "partial",
    lines: [{ stockId: "raw", quantity: 9, received: 2 }],
    receipts: events,
  });
  records("orders", "draft", { ...buyer, status: "draft", lines: [] });
  records(
    "orders",
    "other",
    { ...buyer, status: "ordered", lines: [] },
    "other",
  );
  records("batches", "assigned", {
    recordType: "manufacturingOwner",
    personId: from.id,
    by: from.name,
  });
  records("batches", "job", {
    recordType: "workOrder",
    quantity: 50,
    manufacturingOwnerId: from.id,
    operations: [
      done,
      assignment,
      { assignee: "  WES  " },
      { assigneeId: "different", assignee: "Wes" },
    ],
  });
  records("batches", "closed", {
    recordType: "workOrder",
    completedAt: "yesterday",
    operations: [done],
  });
  records("batches", "cancelled", {
    recordType: "workOrder",
    cancelledAt: "yesterday",
    operations: [assignment],
  });
  records("batches", "batch", {
    index: 1,
    steps: [current, current, next],
    orderId: "open",
    paperwork: "PO with West",
    events,
  });
  records("templates", "template", { steps: [current] });
  records("templates", "archived", { archived: true, steps: [current] });
  const initial = await read();
  const countOnly = await inventoryDuties(db, owner, from, null);
  assert.equal(countOnly.count, 10);
  assert.deepEqual(countOnly.writes, []);
  const plan = await inventoryDuties(db, owner, from, to);
  assert.equal(plan.count, countOnly.count);
  assert.ok(await check(db, plan));
  assert.deepEqual(await read(), initial);
  await db.batch(plan.writes);
  assert.equal(await check(db, plan), false);
  const after = await read();
  assert.notEqual(after.revision, initial.revision);
  assert.equal(after.nextNumber, initial.nextNumber);
  assert.deepEqual(after.items[0], { ...initial.items[0], buyerId: to.id });
  assert.deepEqual(after.items[1], initial.items[1]);
  assert.deepEqual(after.orders[0], initial.orders[0]);
  for (const i of [1, 2])
    assert.deepEqual(after.orders[i], {
      ...initial.orders[i],
      buyerId: to.id,
      buyer: to.name,
    });
  assert.equal(
    JSON.parse(
      db.sqlite
        .prepare("SELECT payload FROM inventory_records WHERE owner_id='other'")
        .get().payload,
    ).buyerId,
    from.id,
  );
  assert.deepEqual(after.manufacturingOwners[0], {
    ...initial.manufacturingOwners[0],
    personId: to.id,
  });
  const moved = { assignee: to.name, assigneeId: to.id };
  assert.deepEqual(after.workOrders[0], {
    ...initial.workOrders[0],
    manufacturingOwnerId: to.id,
    operations: [done, moved, moved, initial.workOrders[0].operations[3]],
  });
  assert.deepEqual(after.workOrders.slice(1), initial.workOrders.slice(1));
  assert.deepEqual(after.batches[0], {
    ...initial.batches[0],
    steps: [
      current,
      { ...current, ownerId: to.id, owner: to.name },
      { ...next, ownerId: to.id, owner: to.name },
    ],
    paperwork: "PO with Wyatt",
  });
  assert.equal(after.templates[0].steps[0].ownerId, to.id);
  assert.deepEqual(after.templates[1], initial.templates[1]);
  assert.equal((await inventoryDuties(db, owner, from, null)).count, 0);
});

test("drivers can rename in transit but must finish the trip before a transfer", async (t) => {
  const { db, records, read } = await setup(t);
  const event = {
    actor: "West",
    title: "Left for vendor",
    to: "With West · Outbound",
  };
  records("batches", "trip", {
    index: 0,
    transit: true,
    steps: [{ ...current, kind: "deliver" }],
    location: event.to,
    paperwork: "With West",
    events: [event],
  });
  await assert.rejects(inventoryDuties(db, owner, from, to), { status: 409 });
  const plan = await inventoryDuties(db, owner, from, {
    ...from,
    name: "Wesley",
  });
  await db.batch(plan.writes);
  const {
    batches: [trip],
  } = await read();
  assert.equal(trip.steps[0].owner, "Wesley");
  assert.equal(trip.steps[0].ownerId, from.id);
  assert.equal(trip.location, "With Wesley · Outbound");
  assert.equal(trip.paperwork, "With Wesley");
  assert.deepEqual(trip.events, [event]);
});
