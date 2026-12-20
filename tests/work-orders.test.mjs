import { destination, ok } from "./helpers/project-destination.mjs";
import { listTasks } from "../functions/api/tasks.js";
import { matchStock } from "../assets/inventory-client.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { stockPosition } from "../assets/work-order-stock.js";

const id = () => crypto.randomUUID();
const conflict = { status: 409 };
async function shop(t, { outside = false, production = true } = {}) {
  const f = await fixture();
  const { db, projectId, itemId, env, owner } = f;
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  directory.vendors.push({ id: id(), name: "Shop supply" });
  const identity = {
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const team = { ...directory, actorName: "Ryan" };
  const occurrenceId = (await f.call("/state")).result.occurrences[0].id;
  const plan = {
    workOrders: production,
    builds: [],
    rate: 80,
    operations: [
      {
        id: id(),
        title: "Mill",
        source: "in-house",
        assignee: "Ryan",
        details: [],
        setups: [
          {
            id: id(),
            title: "Finish",
            details: [{ id: id(), kind: "note", value: "Rev A" }],
          },
        ],
      },
      {
        id: id(),
        title: "Inspect",
        source: "in-house",
        assignee: "Wes",
        details: [],
      },
    ],
  };
  if (outside)
    plan.operations[0] = {
      id: id(),
      title: "Anodize",
      source: "outside",
      vendor: "Shop supply",
      assignee: "Ryan",
      details: [],
    };
  async function save(expected = 200) {
    const response = await f.call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      { plan, occurrenceId },
    );
    assert.equal(response.status, expected, JSON.stringify(response.result));
  }
  await save();
  const read = () => loadInventory(db, owner.id);
  const write = async (command, who = identity) =>
    commitInventory(
      db,
      who,
      {
        expectedRevision: (await read()).revision,
        operationId: id(),
        ...command,
      },
      (state, cmd, now, revisions) =>
        cmd.action === "saveItem"
          ? applyInventory(state, cmd, team, now)
          : applyWorkOrder(db, who, state, cmd, team, now, revisions),
    );
  const release = (options = {}) =>
    write({
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      projectRevision: f.revision(),
      quantity: 10,
      ...options,
    });
  return { f, team, identity, read, write, release, save, plan };
}
function step(order, index = 0, transition = "complete") {
  return {
    action: "advanceWorkOrder",
    workOrderId: order.id,
    opId: order.operations[index].id,
    transition,
  };
}

test("Simultaneous work orders copy setup independently and only post accepted output once", async (t) => {
  const { read, write, release, plan, save, identity, team } = await shop(t);
  const request = {
    operationId: id(),
    expectedRevision: (await read()).revision,
  };
  const first = await release(request);
  assert.deepEqual(await release(request), first);
  plan.operations[0].setups[0].details[0].value = "Rev B";
  await save();
  await release({ quantity: 15 });
  const state = await read();
  const [a, b] = state.workOrders;
  assert.deepEqual(state.batches, []);
  assert.deepEqual(
    state.workOrders.map((w) => w.number),
    ["WO-1001", "WO-1002"],
  );
  assert.notEqual(a.operations[0].id, b.operations[0].id);
  assert.deepEqual(
    state.workOrders.map((w) => w.operations[0].setups[0].details[0].value),
    ["Rev A", "Rev B"],
  );
  assert.equal(a.stockId, b.stockId);
  assert.equal(state.items[0].onHand, 0);
  assert.equal(stockPosition(state, state.items[0]).inProduction, 25);
  await assert.rejects(write({ ...step(a), workOrderId: b.id }), conflict);
  await assert.rejects(write(step(a, 1)), conflict);
  const wes = team.people.find((p) => p.name === "Wes").id;
  const member = {
    ...identity,
    admin: false,
    personId: wes,
    userId: "test-member",
  };
  await assert.rejects(write(step(a), member), { status: 404 });
  const edit = {
    action: "editWorkOrder",
    workOrderId: a.id,
    opId: a.operations[0].id,
    assigneeId: wes,
    minutes: 15,
    actualCost: 20,
    note: "Checked",
  };
  await assert.rejects(write(edit, member), { status: 403 });
  await write(edit);
  await write(step(a), member);
  await assert.rejects(write(edit), conflict);
  const during = await read();
  assert.equal(during.items[0].onHand, 0);
  assert.equal(during.workOrders[0].operations[0].actualCost, 20);
  assert.equal(during.workOrders[1].operations[0].assignee, "Ryan");
  assert.equal(during.workOrders[1].operations[0].progress, undefined);
  await assert.rejects(write({ ...step(a, 1), good: 11 }), { status: 400 });
  const finish = {
    ...step(a, 1),
    good: 8,
    expectedRevision: during.revision,
    operationId: id(),
  };
  const receipt = await write(finish);
  assert.deepEqual(await write(finish), receipt);
  await assert.rejects(write(step(a, 1)), conflict);
  const after = await read();
  assert.equal(after.movements.length, 1);
  assert.equal(after.items[0].onHand, 8);
  assert.equal(after.workOrders[0].good, 8);
  assert.equal(stockPosition(after, after.items[0]).inProduction, 15);
  await write({ action: "cancelWorkOrder", workOrderId: b.id });
  await assert.rejects(write(step(b)), conflict);
  const end = await read();
  assert.equal(stockPosition(end, end.items[0]).inProduction, 0);
  assert.equal(end.items[0].onHand, 8);
});

test("Manual outside work requires ordered, received, and complete, and a linked PO controls receiving", async (t) => {
  const { read, write, release, f, team, identity } = await shop(t, {
    outside: true,
  });
  await release();
  const state = await read();
  const [order] = state.workOrders;
  const link = {
    opId: order.operations[0].id,
    workOrderId: order.id,
    quantity: 10,
    received: 3,
  };
  state.orders.push({ status: "partial", lines: [link] });
  const act = (cmd) =>
    applyWorkOrder(
      f.db,
      identity,
      state,
      cmd,
      team,
      new Date().toISOString(),
      new Map(),
    );
  await assert.rejects(act(step(order, 0, "order")), conflict);
  await assert.rejects(
    act({ action: "cancelWorkOrder", workOrderId: order.id }),
    conflict,
  );
  const edit = {
    action: "editWorkOrder",
    workOrderId: order.id,
    opId: link.opId,
    vendorId: "",
  };
  await assert.rejects(act(edit), conflict);
  await assert.rejects(write(step(order)), conflict);
  await write(step(order, 0, "order"));
  await assert.rejects(write(edit), conflict);
  await assert.rejects(write(step(order)), conflict);
  await write(step(order, 0, "receive"));
  await write(step(order));
  const progress = (await read()).workOrders[0].operations[0].progress;
  assert.deepEqual(
    progress.events.map((e) => e.stage),
    ["ordered", "received", "completed"],
  );
  await write({ ...step(order, 1), good: 0 });
  assert.equal((await read()).movements.length, 0);
});

test("Release checks the current setup, stock identity, committed demand and outstanding production", async (t) => {
  const { read, release, write, f, plan, save } = await shop(t, {
    production: false,
  });
  await assert.rejects(release(), conflict);
  const legacyRevision = f.revision();
  plan.workOrders = true;
  await save();
  assert.notEqual(f.revision(), legacyRevision);
  await assert.rejects(release({ projectRevision: legacyRevision }), conflict);
  await assert.rejects(release({ stockId: id() }), conflict);
  await assert.rejects(release({ quantity: 1.5 }), { status: 400 });
  plan.workOrders = false;
  await save(400);
  plan.workOrders = true;
  const item = {
    projectId: f.projectId,
    itemId: f.itemId,
    unit: "pcs",
    minStock: 10,
    reorderQty: 10,
    name: "Bracket",
    initialQuantity: 10,
    made: true,
  };
  const { itemId: stockId } = await write({ action: "saveItem", item });
  const suggestion = { suggested: true, stockId };
  await release(suggestion);
  await assert.rejects(release(suggestion), conflict);
  await write({
    action: "saveItem",
    item: { ...item, id: stockId, initialQuantity: 0, committed: 10 },
  });
  await release(suggestion);
  const state = await read();
  assert.equal(state.workOrders.length, 2);
  assert.equal(stockPosition(state, state.items[0]).projected, 20);
  assert.equal(state.items[0].onHand, 10);
});

test("Manual work can stay unstocked only when released without a linked inventory record", async (t) => {
  const { read, release, write } = await shop(t);
  await assert.rejects(
    release({ suggested: true, trackStock: false }),
    conflict,
  );
  await release({ trackStock: false });
  const state = await read();
  assert.equal(state.items.length, 0);
  const [oneOff] = state.workOrders;
  assert.equal(oneOff.stockId, "");
  await release();
  await release({ trackStock: false });
  const withStock = await read();
  assert.equal(withStock.items.length, 1);
  assert.equal(withStock.workOrders[2].stockId, withStock.items[0].id);
  await write(step(oneOff));
  await write({ ...step(oneOff, 1), good: 9 });
  const end = await read();
  assert.equal(end.workOrders[0].good, 9);
  assert.equal(end.items[0].onHand, 0);
  assert.equal(end.movements.length, 0);
});

test("A setup change during final completion rolls back the stock receipt and order together", async (t) => {
  const { f, release, read, write, identity, team, save, plan } = await shop(t);
  await release();
  const [job] = (await read()).workOrders;
  await write(step(job));
  const before = await read();
  const command = {
    ...step(job, 1),
    operationId: id(),
    expectedRevision: before.revision,
  };
  await assert.rejects(
    commitInventory(
      f.db,
      identity,
      command,
      async (state, cmd, now, revisions) => {
        const result = await applyWorkOrder(
          f.db,
          identity,
          state,
          cmd,
          team,
          now,
          revisions,
        );
        plan.operations[0].title = "CNC mill";
        await save();
        return result;
      },
    ),
    conflict,
  );
  assert.deepEqual(await read(), before);
  await write(command);
  const after = await read();
  assert.equal(after.items[0].onHand, 10);
  assert.equal(after.movements.length, 1);
  assert.equal(after.workOrders[0].operations[0].title, "Mill");
});

test("Work-order claims cannot take another team's task or affect a parallel order", async (t) => {
  const { read, write, release, plan, save, identity, team } = await shop(t);
  Object.assign(plan.operations[0], { department: "Lathe", assignee: "" });
  await save();
  await release();
  await release();
  const [first, second] = (await read()).workOrders;
  const wes = team.people.find((p) => p.name === "Wes");
  const member = { ...identity, admin: false, userId: "wes", personId: wes.id };
  const claim = { ...step(first), action: "claim" };
  await assert.rejects(write(claim, member), { status: 404 });
  wes.departments = ["Lathe"];
  await assert.rejects(
    write({ ...claim, opId: first.operations[1].id }, member),
    { status: 404 },
  );
  await assert.rejects(
    write({ ...claim, action: "assign", assigneeId: wes.id }, member),
    { status: 403 },
  );
  await write(
    { ...claim, assigneeId: identity.personId, department: "Mill" },
    member,
  );
  const [claimed, unclaimed] = (await read()).workOrders;
  assert.equal(claimed.operations[0].department, "Lathe");
  assert.equal(claimed.operations[0].assigneeId, wes.id);
  assert.deepEqual(unclaimed, second);
  await assert.rejects(write(claim, member), { status: 404 });
  await write(step(first), member);
  await assert.rejects(
    write({ ...claim, action: "assign", department: "Shipping" }),
    { status: 409 },
  );
});

test("legacy released work keeps its exact part, step and stock after archive without rewriting ledger history", async (t) => {
  const { f, release, read, write } = await shop(t);
  await release();
  const sql = f.db.sqlite;
  const before = await read();
  const [job] = before.workOrders;
  assert.match(job.partId, /^[a-f0-9]{32}$/);
  assert.equal(job.partId, before.items[0].partId);
  await assert.rejects(release({ partId: "f".repeat(32) }), { status: 404 });
  sql.exec(
    "UPDATE inventory_records SET payload=json_remove(payload,'$.partId'); UPDATE inventory_routes SET payload=json_remove(payload,'$.partId')",
  );
  const payloads = () =>
    sql
      .prepare(
        "SELECT payload FROM inventory_records UNION ALL SELECT payload FROM inventory_routes",
      )
      .all();
  const legacy = payloads();
  sql
    .prepare(
      "INSERT INTO engine_project_archives(project_id,archived_at) VALUES(?,?)",
    )
    .run(f.projectId, new Date().toISOString());
  assert.deepEqual(await read(), before);
  await assert.rejects(release(), conflict);
  assert.deepEqual(payloads(), legacy);
  await write(step(job));
  const during = await read();
  assert.equal(during.workOrders[0].partId, job.partId);
  assert.equal(during.workOrders[0].operations[0].id, job.operations[0].id);
  assert.equal(payloads()[0].payload, legacy[0].payload);
  await write(step(job, 1));
  const done = await read();
  assert.equal(done.items[0].onHand, job.quantity);
  assert.equal(done.movements[0].partId, job.partId);
  assert.equal(done.movements[0].itemId, job.stockId);
  assert.equal(done.workOrders[0].occurrenceId, job.occurrenceId);
  await write({
    action: "releaseWorkOrder",
    partId: job.partId,
    projectRevision: f.revision(),
    quantity: 2,
  });
  const again = await read();
  assert.equal(again.workOrders[1].fromParts, true);
  assert.equal(again.workOrders[1].stockId, job.stockId);
  assert.equal(again.workOrders[1].partId, job.partId);
  assert.equal(again.items.length, 1);
});

test("a shared part with only pinned uses can release and finish work from Parts without reopening a removed placement", async (t) => {
  const { f, read, write, release, identity } = await shop(t);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 2 },
    }),
  );
  const before = ok(await f.call("/state"));
  const { partId, occurrenceId } = before.libraryItems.find(
    (row) => row.itemId === f.itemId,
  );
  ok(await f.call("/occurrences/" + occurrenceId + "/archive", "POST"));
  const removed = ok(await f.call("/state"));
  assert.ok(removed.occurrences[0].removed_at);
  await assert.rejects(release(), { status: 409 });
  await assert.rejects(release({ partId, fromParts: true }), { status: 409 });
  await write({
    action: "releaseWorkOrder",
    partId,
    projectRevision: f.revision(),
    quantity: 4,
  });
  const [job] = (await read()).workOrders;
  assert.equal(job.fromParts, true);
  assert.equal(job.partId, partId);
  assert.equal(job.occurrenceId, occurrenceId);
  assert.equal(
    (await listTasks(f.db, identity)).tasks.filter(
      (task) => task.workOrderId === job.id,
    ).length,
    2,
  );
  await write(step(job));
  await write(step(job, 1));
  const done = await read();
  const stock = matchStock(done, {
    projectId: target.projectId,
    itemId: pin.itemId,
  });
  assert.equal(stock.onHand, 4);
  assert.equal(stock.partId, partId);
  assert.deepEqual(ok(await f.call("/state")).occurrences, removed.occurrences);
});

test("an unplaced imported definition can release a Parts work order and receive its output without inventing a placement", async (t) => {
  const { f, read, write, identity } = await shop(t);
  const { partId } = ok(await f.call("/state")).libraryItems.find(
    (row) => row.itemId === f.itemId,
  );
  f.db.sqlite
    .prepare("DELETE FROM engine_occurrences WHERE project_id=? AND item_id=?")
    .run(f.projectId, f.itemId);
  await write({
    action: "releaseWorkOrder",
    partId,
    projectRevision: f.revision(),
    quantity: 3,
  });
  const [job] = (await read()).workOrders;
  assert.equal(job.fromParts, true);
  assert.equal(job.partId, partId);
  assert.equal(job.occurrenceId, null);
  assert.equal(
    (await listTasks(f.db, identity)).tasks.filter(
      (task) => task.workOrderId === job.id,
    ).length,
    2,
  );
  await write(step(job));
  await write(step(job, 1));
  const done = await read();
  assert.equal(done.items[0].onHand, 3);
  assert.equal(done.items[0].partId, partId);
  assert.deepEqual(ok(await f.call("/state")).occurrences, []);
});
