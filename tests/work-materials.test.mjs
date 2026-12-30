import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { ok } from "./helpers/project-destination.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { advanceWorkOrderTask } from "../functions/api/inventory.js";
import { listTasks } from "../functions/api/tasks.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import { decideWork } from "../functions/api/work-holds.js";
import {
  changeMaterials,
  reconcileMaterials,
} from "../functions/api/work-materials.js";
import { transferStock } from "../functions/api/stock-locations.js";
import { stockLocations } from "../assets/stock-locations.js";

const id = () => crypto.randomUUID();
const conflict = { status: 409 };
const invalid = { status: 400 };
const team = { actorName: "Ryan" };
const time = "2026-12-20T12:00:00.000Z";

function stock(unit = "pcs") {
  const item = {
    id: id(),
    unit,
    location: "Shelf A",
    onHand: 10,
    committed: 3,
  };
  const jobs = [1, 2].map((i) => ({
    id: id(),
    stockId: id(),
    number: "WO-" + i,
    partId: id(),
  }));
  const state = { items: [item], workOrders: jobs, movements: [] };
  const apply = (job, kind, quantity, extra = {}) =>
    changeMaterials(
      state,
      {
        action: "workMaterial",
        workOrderId: job.id,
        stockId: item.id,
        kind,
        quantity,
        ...extra,
      },
      team,
      time,
    );
  const check = () => reconcileMaterials(state, {}, team, time);
  return { state, item, jobs, apply, check };
}

test("only unreserved physical stock can be reserved, with requirements tracked separately from issues", () => {
  const {
    jobs: [first, second],
    item,
    state,
    apply,
    check,
  } = stock("m");
  apply(first, "require", 20);
  apply(first, "reserve", 9.8);
  assert.throws(() => apply(second, "reserve", 0.2001), conflict);
  apply(second, "reserve", 0.2);
  check();
  assert.equal(item.onHand, 10);
  assert.equal(state.movements.length, 0);
  apply(second, "release", 0.1);
  apply(second, "consume", 0.1);
  assert.equal(item.onHand, 9.9);
  assert.equal(item.committed, 3);
  assert.deepEqual(second.materials, [
    { stockId: item.id, unit: "m", required: 0.2, reserved: 0, consumed: 0.1 },
  ]);
  assert.throws(() => apply(second, "consume", 0.1), conflict);
  assert.throws(() => apply(second, "reserve", 0.2), conflict);
  assert.throws(() => apply(second, "require", 0), conflict);
  apply(second, "reserve", 0.1);
  apply(second, "consume", 0.1);
  assert.equal(item.onHand, 9.8);
  assert.equal(second.materials[0].consumed, 0.2);
  assert.throws(() => apply(first, "require", 5), conflict);
  apply(first, "release", 9.8);
  apply(first, "require", 0);
  assert.deepEqual(first.materials, []);
  assert.deepEqual(
    first.materialHistory.map((h) => h.kind),
    ["require", "reserve", "release", "require"],
  );
  assert.ok(
    first.materialHistory.every(
      (row) =>
        row.at === time && row.by === team.actorName && row.stockId === item.id,
    ),
  );
  check();
});

test("material controls validate quantity, item, order, and the output's stable identity", () => {
  const {
    jobs: [job],
    item,
    state,
    apply,
  } = stock();
  for (const quantity of [NaN, -1, 0, 1e10, 0.00001, 1.5, "1", null])
    assert.throws(() => apply(job, "reserve", quantity), invalid);
  assert.throws(() => apply(job, "unknown", 1), invalid);
  assert.throws(() => apply(job, "consume", 1), conflict);
  assert.throws(
    () => apply(job, "reserve", 1, { workOrderId: id() }),
    conflict,
  );
  assert.throws(() => apply(job, "reserve", 1, { stockId: id() }), conflict);
  item.archived = true;
  assert.throws(() => apply(job, "reserve", 1), conflict);
  item.archived = false;
  state.items.push({ ...item, id: job.stockId });
  assert.throws(
    () => apply(job, "reserve", 1, { stockId: job.stockId }),
    conflict,
  );
  item.partId = job.partId;
  assert.throws(() => apply(job, "reserve", 1), conflict);
  delete item.partId;
  Object.assign(item, { projectId: "project", itemId: "local" });
  Object.assign(job, { projectId: "source", itemId: "original" });
  state.partAliases = { "project/local": job.partId };
  assert.throws(() => apply(job, "reserve", 1), conflict);
  assert.equal(job.materials, undefined);
  assert.equal(state.movements.length, 0);
});

test("a requirement protects units and archival, and closure returns only the unused reservation", () => {
  for (const end of ["completedAt", "cancelledAt", "scrappedAt"]) {
    const {
      jobs: [job],
      item,
      state,
      apply,
      check,
    } = stock();
    apply(job, "require", 6);
    item.archived = true;
    assert.throws(check, conflict);
    item.archived = false;
    item.unit = "m";
    assert.throws(check, conflict);
    item.unit = "pcs";
    apply(job, "reserve", 6);
    apply(job, "consume", 2);
    item.onHand = 3;
    assert.throws(check, conflict);
    item.onHand = 8;
    job[end] = time;
    check();
    check();
    assert.equal(job.materials[0].reserved, 0);
    assert.equal(job.materials[0].consumed, 2);
    assert.equal(job.materialHistory.length, 4);
    assert.equal(job.materialHistory.at(-1).automatic, true);
    assert.equal(job.materialHistory.at(-1).quantity, 4);
    assert.equal(item.onHand, 8);
    assert.equal(state.movements.length, 1);
    assert.throws(() => apply(job, "consume", 1), conflict);
    assert.throws(() => apply(job, "reserve", 1), conflict);
  }
});

async function shop(t, { held = false } = {}) {
  const f = await fixture();
  const { db, env, owner, projectId, itemId } = f;
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  const identity = {
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  const operations = ["Mill", "Inspect"].map((title) => ({
    id: id(),
    title,
    assignee: "Ryan",
    source: "in-house",
    details: [],
  }));
  const request = async (path, payload, method = "POST") =>
    ok(
      await f.call("/items/" + itemId + "/" + path, method, {
        occurrenceId,
        ...payload,
      }),
    );
  await request(
    "manufacturing",
    { plan: { workOrders: true, rate: 80, builds: [], operations } },
    "PATCH",
  );
  const release = () =>
    request("releases", {
      whatChanged: "Adjust bore",
      whyChanged: "Bearing clearance",
      fileIds: [],
    });
  const design = held ? await release() : null;
  const approve = (op) =>
    request("approvals", { releaseId: design.releaseId, opId: op.id });
  const read = () => loadInventory(db, owner.id);
  const write = async (command) =>
    commitInventory(
      db,
      identity,
      {
        operationId: id(),
        expectedRevision: (await read()).revision,
        ...command,
      },
      (state, cmd, now, revisions) => {
        const args = [
          db,
          identity,
          state,
          cmd,
          { ...directory, ...team },
          now,
          revisions,
        ];
        if (cmd.action === "workMaterial")
          return changeMaterials(state, cmd, team, now);
        if (cmd.action === "decideWork") return decideWork(...args);
        if (cmd.action === "transferStock")
          return transferStock(state, cmd, team, now);
        if (["saveItem", "adjust", "archiveItem"].includes(cmd.action))
          return applyInventory(state, cmd, team, now);
        return applyWorkOrder(...args);
      },
    );
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      name: "Aluminum blank",
      unit: "pcs",
      initialQuantity: 10,
      location: "Rack 1",
    },
  });
  const { workOrderId } = await write({
    action: "releaseWorkOrder",
    projectId,
    itemId,
    occurrenceId,
    projectRevision: f.revision(),
    quantity: 8,
    allowReviewHolds: held,
    expectedReleaseId: design?.releaseId || "",
  });
  const materials = (kind, quantity, extra = {}) =>
    write({
      action: "workMaterial",
      workOrderId,
      stockId,
      kind,
      quantity,
      ...extra,
    });
  await materials("reserve", 8);
  return {
    db,
    identity,
    read,
    write,
    materials,
    stockId,
    workOrderId,
    release,
    approve,
    operations,
  };
}

test("racing material issues, stale adjustments and duplicate receipts preserve the ledger and selected bin", async (t) => {
  const { read, write, materials, stockId, workOrderId } = await shop(t);
  await write({
    action: "transferStock",
    itemId: stockId,
    fromLocation: "Rack 1",
    toLocation: "Saw",
    quantity: 6,
  });
  const before = await read();
  await assert.rejects(
    write({
      action: "adjust",
      itemId: stockId,
      delta: -3,
      reason: "Stocktake",
    }),
    conflict,
  );
  await assert.rejects(materials("consume", 5), conflict);
  await assert.rejects(
    materials("consume", 2, { location: "Missing" }),
    conflict,
  );
  assert.deepEqual(await read(), before);
  const commands = [id(), id()].map((operationId) => ({
    action: "workMaterial",
    workOrderId,
    stockId,
    kind: "consume",
    quantity: 5,
    location: " SAW ",
    expectedRevision: before.revision,
    operationId,
  }));
  const results = await Promise.allSettled(commands.map(write));
  const winner = results.findIndex((row) => row.status === "fulfilled");
  assert.notEqual(winner, -1, JSON.stringify(results));
  assert.equal(results[1 - winner].reason.status, 409);
  assert.deepEqual(await write(commands[winner]), results[winner].value);
  await assert.rejects(write({ ...commands[winner], quantity: 4 }), conflict);
  const state = await read();
  const raw = state.items.find((row) => row.id === stockId);
  assert.deepEqual(stockLocations(raw), [
    { location: "Rack 1", quantity: 4 },
    { location: "Saw", quantity: 1 },
  ]);
  const issues = state.movements.filter(
    (row) => row.workOrderId === workOrderId,
  );
  assert.equal(issues.length, 1);
  assert.equal(issues[0].delta, -5);
  assert.equal(issues[0].location, "Saw");
  assert.equal(issues[0].locationBalance, 1);
  assert.equal(
    state.workOrders[0].materialHistory.at(-1).movementId,
    issues[0].id,
  );
  assert.equal(state.workOrders[0].materials[0].reserved, 3);
  await write({ action: "cancelWorkOrder", workOrderId });
  const closed = await read();
  assert.equal(closed.workOrders[0].materials[0].reserved, 0);
  assert.equal(closed.workOrders[0].materials[0].consumed, 5);
  assert.equal(closed.items.find((row) => row.id === stockId).onHand, 5);
});

test("issues obey the current operation's approval and later decisions, including a forged future operation ID", async (t) => {
  const { read, write, materials, workOrderId, release, approve, operations } =
    await shop(t, { held: true });
  await approve(operations[1]);
  const before = await read();
  const forged = { opId: before.workOrders[0].operations[1].id };
  await assert.rejects(materials("consume", 1, forged), conflict);
  assert.deepEqual(await read(), before);
  await approve(operations[0]);
  await materials("consume", 1);
  const { releaseId } = await release();
  const decision = {
    action: "decideWork",
    workOrderId,
    releaseId,
    note: "Review bearing clearance.",
  };
  await assert.rejects(materials("consume", 1), conflict);
  await write({ ...decision, decision: "stop" });
  await assert.rejects(materials("consume", 1), conflict);
  await materials("release", 1);
  await write({ ...decision, decision: "continue" });
  await materials("consume", 2);
  await write({ ...decision, decision: "scrap" });
  const final = await read();
  assert.equal(final.workOrders[0].materials[0].reserved, 0);
  assert.equal(final.workOrders[0].materials[0].consumed, 3);
  assert.equal(final.workOrders[0].materialHistory.at(-1).quantity, 4);
});

test("task completion releases unused stock without exposing material history or inventing consumption", async (t) => {
  const { db, identity, read, materials, stockId, workOrderId } = await shop(t);
  await materials("consume", 3);
  const member = { ...identity, userId: "team-account", admin: false };
  member.directory.people.find((p) => p.id === member.personId).departments = [
    "Machining",
  ];
  const { tasks } = await listTasks(db, member);
  assert.doesNotMatch(
    JSON.stringify(tasks),
    /materialHistory|Aluminum blank|Rack 1|workMaterial/,
  );
  const [job] = (await read()).workOrders;
  for (const op of job.operations)
    await advanceWorkOrderTask(db, member, {
      action: "advanceWorkOrder",
      workOrderId,
      opId: op.id,
      transition: "complete",
      expectedRevision: (await read()).revision,
      operationId: id(),
    });
  const final = await read();
  const [finished] = final.workOrders;
  assert.ok(finished.completedAt);
  assert.equal(finished.materials[0].reserved, 0);
  assert.equal(finished.materials[0].consumed, 3);
  assert.equal(finished.materialHistory.at(-1).quantity, 5);
  assert.equal(finished.materialHistory.at(-1).by, "Ryan");
  assert.equal(final.items.find((item) => item.id === stockId).onHand, 7);
  assert.equal(final.items.find((item) => item.id === job.stockId).onHand, 8);
});

test("an unreserved requirement prevents changing units or archiving the stock until removed", async (t) => {
  const { read, write, materials } = await shop(t);
  const item = { name: "Coolant", unit: "liter" };
  const { itemId: stockId } = await write({ action: "saveItem", item });
  const changeUnit = {
    action: "saveItem",
    item: { ...item, id: stockId, unit: "gal" },
  };
  const archive = { action: "archiveItem", itemId: stockId };
  await materials("require", 0.125, { stockId });
  const before = await read();
  await assert.rejects(write(changeUnit), conflict);
  await assert.rejects(write(archive), conflict);
  assert.deepEqual(await read(), before);
  await materials("require", 0, { stockId });
  await write(changeUnit);
  await write(archive);
  const final = (await read()).items.find((row) => row.id === stockId);
  assert.equal(final.unit, "gal");
  assert.equal(final.archived, true);
});
