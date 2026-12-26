import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import { operationStatus } from "../assets/manufacturing/workflow.js";
import {
  loadInventory,
  commitInventory,
} from "../functions/api/inventory-store.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { readDirectory } from "../functions/api/team-directory.js";

const id = () => crypto.randomUUID();
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const { projectId, itemId, db, owner, env } = f;
  const directory = await readDirectory(env, owner.id);
  const vendor = { id: id(), name: "Precision shop" };
  directory.vendors.push(vendor);
  const identity = {
    admin: true,
    ownerId: owner.id,
    userId: owner.id,
    directory,
    personId: directory.ownerPersonId,
  };
  const plan = {
    ...emptyManufacturing(),
    operations: [
      {
        id: id(),
        source: "outside",
        title: "CNC mill",
        assignee: "Ryan",
        vendor: vendor.name,
        details: [],
      },
      {
        id: id(),
        source: "in-house",
        title: "Inspect",
        assignee: "Wes",
        details: [],
      },
    ],
  };
  const save = (record, revision = f.revision()) =>
    f.call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      { plan: record },
      { revision },
    );
  seedLegacyBuild(f, plan);
  const inventory = () => loadInventory(db, owner.id);
  const read = async () => {
    const { result } = await f.call("/state");
    return {
      operations: result.items[0].fields.manufacturing.operations,
      revision: result.project.revision,
    };
  };
  const write = async (command, advance) =>
    commitInventory(
      db,
      identity,
      {
        expectedRevision: (await inventory()).revision,
        operationId: id(),
        ...command,
      },
      advance ||
        ((state, command, now) =>
          applyInventory(
            state,
            command,
            { ...directory, actorName: "Ryan" },
            now,
          )),
    );
  const link = {
    occurrenceId: (await f.call("/state")).result.occurrences[0].id,
    projectId,
    itemId,
    opId: plan.operations[0].id,
    opTitle: "CNC mill",
  };
  // Exercise the shared commit boundary independently of the route forms.
  function draft(existing) {
    return write({ action: "saveRouteOrder" }, (state, cmd, now) => {
      const body = {
        action: "saveOrder",
        order: {
          id: existing,
          vendorId: vendor.id,
          buyerId: identity.personId,
          lines: [
            {
              description: "Bracket",
              unit: "pcs",
              quantity: 10,
              unitCents: 1200,
            },
          ],
        },
      };
      const result = applyInventory(state, body, directory, now);
      const order = state.orders.find((o) => o.id === result.orderId);
      order.routeOrder = true;
      Object.assign(order.lines[0], link);
      return { ...result, lineId: order.lines[0].id };
    });
  }
  return { f, read, write, plan, draft, save, inventory, link };
}

test("Direct PO locks its operation, records each stage once and leaves the final inspection for the next person", async (t) => {
  const { f, read, write, plan, draft, save, inventory } = await setup(t);
  const first = await draft();
  const locked = (await read()).revision;
  assert.notEqual(locked, f.revision());
  assert.equal(
    (await save({ ...plan, operations: [] })).status,
    409,
    "A stale editor cannot remove the operation",
  );
  assert.equal((await save({ ...plan, operations: [] }, locked)).status, 400);
  const updated = structuredClone(plan);
  updated.operations[0].partCost = 12;
  assert.equal(
    (await save(updated, locked)).status,
    200,
    "Estimates remain editable",
  );
  const { orderId, lineId } = await draft(first.orderId);
  assert.equal(
    (await read()).revision,
    f.revision(),
    "Price-only draft edits do not invalidate the project",
  );
  const place = {
    action: "place",
    orderId,
    operationId: id(),
    expectedRevision: (await inventory()).revision,
  };
  assert.deepEqual(await write(place), await write(place));
  const ordered = await read();
  assert.equal(ordered.operations[0].progress.stage, "ordered");
  assert.equal(ordered.operations[0].partCost, 12);
  const receive = (quantity) =>
    write({ action: "receive", orderId, lines: [{ lineId, quantity }] });
  await receive(6);
  assert.deepEqual(await read(), ordered);
  await receive(4);
  const { operations } = await read();
  assert.deepEqual(
    operations[0].progress.events.map((e) => e.stage),
    ["ordered", "received"],
  );
  assert.equal(operationStatus(operations, operations[0]).action, "complete");
  assert.equal(operationStatus(operations, operations[1]).bucket, "upcoming");
});

test("A concurrent project write aborts the entire inventory command and cancellation releases an ordered line", async (t) => {
  const { f, read, write, draft, inventory, save, plan } = await setup(t);
  const { orderId } = await draft();
  const initial = await inventory();
  const { db } = f;
  const batch = db.batch.bind(db);
  const unrelated = id();
  db.batch = async (statements) => {
    if (statements.length >= 4) {
      db.sqlite
        .prepare("UPDATE engine_projects SET revision=? WHERE id=?")
        .run(unrelated, f.projectId);
      db.batch = batch;
    }
    return batch(statements);
  };
  await assert.rejects(write({ action: "place", orderId }), { status: 409 });
  assert.deepEqual(await inventory(), initial);
  const project = await read();
  assert.equal(project.revision, unrelated);
  assert.equal(project.operations[0].progress, undefined);
  await write({ action: "place", orderId });
  await write({ action: "cancel", orderId });
  const cancelled = await read();
  assert.equal(cancelled.operations[0].progress, undefined);
  assert.equal(
    (await save({ ...plan, operations: [] }, cancelled.revision)).status,
    200,
  );
});

test("Batch completion releases the next operation and repeat batches retain the original event history", async (t) => {
  const { write, read, plan, save, link } = await setup(t);
  async function run() {
    const batchId = id();
    await write({ action: "startBatch" }, (state, cmd, now) => {
      state.batches.push({
        ...link,
        id: batchId,
        steps: [{}],
        index: 0,
        createdAt: now,
        events: [],
      });
      return { batchId };
    });
    const active = await read();
    assert.equal(
      (
        await save(
          { ...plan, operations: plan.operations.slice(1) },
          active.revision,
        )
      ).status,
      400,
    );
    await write(
      { action: "advanceBatch", batchIds: [batchId] },
      (state, cmd, now) => {
        const batch = state.batches.find((b) => b.id === batchId);
        batch.index = 1;
        batch.completedAt = now;
        return { batchId };
      },
    );
    return (await read()).operations;
  }
  const done = await run();
  assert.equal(done[0].progress.stage, "completed");
  assert.equal(operationStatus(done, done[1]).bucket, "ready");
  assert.deepEqual(await run(), done);
});

test("Archiving a draft's part stops placement but the draft can still be cancelled", async (t) => {
  const { f, read, write, draft, inventory, link } = await setup(t);
  const { orderId } = await draft();
  const archive = await f.call(
    "/occurrences/" + link.occurrenceId + "/archive",
    "POST",
    {},
    { revision: (await read()).revision },
  );
  assert.equal(archive.status, 200);
  const before = await inventory();
  await assert.rejects(write({ action: "place", orderId }), { status: 409 });
  assert.deepEqual(await inventory(), before);
  await write({ action: "cancel", orderId });
  assert.equal((await inventory()).orders[0].status, "cancelled");
});

test("Preserved links guard source revisions even when the plan itself did not change", async (t) => {
  const { f, write, draft, inventory, link } = await setup(t);
  const stale = f.revision();
  await draft();
  const before = await inventory();
  await assert.rejects(
    write({ action: "saveRouteOrder" }, (state, cmd, now, validated) => {
      validated.set(link.projectId, stale);
      state.orders[0].notes = "Stale draft";
      return {};
    }),
    { status: 409 },
  );
  assert.deepEqual(await inventory(), before);
});
