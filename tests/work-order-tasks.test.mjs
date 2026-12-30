import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import { listTasks, updateTask } from "../functions/api/tasks.js";
import { advanceWorkOrderTask } from "../functions/api/inventory.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";

const id = () => crypto.randomUUID();

test("an imported design with no placements exposes only work released against its exact company ID", async (t) => {
  const { db, env, owner, call, projectId, itemId } = await fixture();
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  const identity = {
    admin: true,
    ownerId: owner.id,
    userId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const { partId, occurrenceId } = (await call("/state")).result
    .libraryItems[0];
  db.sqlite.exec("SAVEPOINT original_placement");
  db.sqlite
    .prepare("DELETE FROM engine_occurrences WHERE project_id=? AND id=?")
    .run(projectId, occurrenceId);
  const job = {
    id: id(),
    number: "WO-1001",
    projectId,
    itemId,
    partId,
    fromParts: true,
    occurrenceId: null,
    quantity: 4,
    unit: "pcs",
    operations: [
      { id: id(), title: "Mill", source: "in-house", assignee: "Ryan" },
    ],
  };
  const releases = {
    batches: [],
    orders: [],
    revision: id(),
    workOrders: [
      job,
      { ...job, id: id(), occurrenceId: id() },
      { ...job, id: id(), fromParts: false },
      { ...job, id: id(), partId: "a".repeat(32) },
    ],
  };
  const { tasks } = await listTasks(db, identity, releases);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].workOrderId, job.id);
  assert.equal(tasks[0].partId, partId);
  assert.equal(tasks[0].occurrenceId, null);
  db.sqlite.exec("ROLLBACK TO original_placement; RELEASE original_placement");
  const later = await listTasks(db, identity, releases);
  assert.deepEqual(later.tasks, tasks);
});

test("My tasks follows released work orders independently and never advances a setup", async (t) => {
  const { db, env, owner, projectId, itemId, call, revision } = await fixture();
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  const admin = {
    admin: true,
    ownerId: owner.id,
    userId: owner.id,
    directory,
    personId: directory.ownerPersonId,
  };
  const member = {
    ...admin,
    admin: false,
    personId: directory.people.find((p) => p.name === "Wes").id,
    userId: "wes-user",
  };
  directory.people.find((p) => p.id === member.personId).departments = [
    "Machining",
  ];
  const occurrenceId = (await call("/state")).result.occurrences[0].id;
  const step = (title, assignee) => ({
    id: id(),
    title,
    assignee,
    source: "in-house",
    details: [],
  });
  const operations = [
    step("Mill", "Ryan"),
    {
      ...step("Inspect", "Wes"),
      details: [
        { id: id(), kind: "note", value: "Private fixture note" },
        { id: id(), kind: "procedure", value: "Check datum A." },
      ],
    },
  ];
  const plan = {
    workOrders: true,
    operations,
    builds: [],
    quantity: null,
    rate: null,
  };
  const saved = await call("/items/" + itemId + "/manufacturing", "PATCH", {
    occurrenceId,
    plan,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.result));
  const read = async (who = admin, state) =>
    (await listTasks(db, who, state)).tasks;
  assert.deepEqual(await read(), []);
  await assert.rejects(
    updateTask(db, admin, {
      projectId,
      itemId,
      occurrenceId,
      opId: operations[0].id,
      operationId: id(),
      action: "complete",
      expectedRevision: revision(),
    }),
    { status: 404 },
  );
  const stock = () => loadInventory(db, owner.id);
  const release = async (quantity) =>
    commitInventory(
      db,
      admin,
      {
        action: "releaseWorkOrder",
        projectId,
        itemId,
        occurrenceId,
        quantity,
        projectRevision: revision(),
        operationId: id(),
        expectedRevision: (await stock()).revision,
      },
      (state, cmd, now, revisions) =>
        applyWorkOrder(
          db,
          admin,
          state,
          cmd,
          { ...directory, actorName: "Ryan" },
          now,
          revisions,
        ),
    );
  const first = await release(3);
  const second = await release(8);
  const tasks = await read();
  const ready = tasks.filter((row) => row.bucket === "ready");
  assert.deepEqual(
    ready.map((r) => r.quantity),
    ["3 pcs", "8 pcs"],
  );
  assert.equal(new Set(ready.map((r) => r.notificationId)).size, 2);
  assert.equal(new Set(ready.map((r) => r.workOrderNumber)).size, 2);
  const scope = await read(member);
  assert.equal(scope.length, 2);
  assert.ok(scope.every((r) => r.bucket === "upcoming" && !r.action));
  assert.doesNotMatch(
    JSON.stringify(scope),
    /Mill|Ryan|Private fixture note|Check datum A/,
  );
  const command = (t) => ({
    action: "advanceWorkOrder",
    opId: t.opId,
    workOrderId: t.workOrderId,
    transition: "complete",
    operationId: id(),
    expectedRevision: t.revision,
  });
  await assert.rejects(advanceWorkOrderTask(db, member, command(ready[0])), {
    status: 404,
  });
  await assert.rejects(advanceWorkOrderTask(db, member, command(scope[0])), {
    status: 404,
  });
  await assert.rejects(
    advanceWorkOrderTask(db, admin, {
      ...command(ready[0]),
      workOrderId: second.workOrderId,
    }),
    { status: 409 },
  );
  await advanceWorkOrderTask(db, admin, command(ready[0]));
  const mine = await read(member);
  const operation = mine.find((row) => row.bucket === "ready").setup
    .operations[0];
  assert.equal(operation.title, "Inspect");
  assert.deepEqual(
    operation.details.map((d) => d.value),
    ["Check datum A."],
  );
  assert.doesNotMatch(JSON.stringify(mine), /Mill|Ryan|Private fixture note/);
  assert.equal(mine.find((row) => row.bucket === "upcoming").setup, undefined);
  assert.equal(
    mine.find((row) => row.bucket === "ready").workOrderId,
    first.workOrderId,
  );
  assert.equal(
    mine.find((row) => row.bucket === "upcoming").workOrderId,
    second.workOrderId,
  );
  const done = {
    ...command(mine.find((row) => row.bucket === "ready")),
    good: 2,
  };
  const result = await advanceWorkOrderTask(db, member, done);
  assert.deepEqual(await advanceWorkOrderTask(db, member, done), result);
  assert.equal((await stock()).items[0].onHand, 2);
  assert.deepEqual(
    (await read())
      .filter((row) => row.bucket === "ready")
      .map((row) => row.workOrderId),
    [second.workOrderId],
  );
  const changed = await stock();
  const open = changed.workOrders[1];
  const line = {
    projectId,
    itemId,
    workOrderId: open.id,
    opId: open.operations[0].id,
    quantity: 8,
    received: 2,
  };
  changed.orders.push({ routeOrder: true, status: "partial", lines: [line] });
  assert.ok(
    !(await read(admin, changed)).some((row) => row.opId === line.opId),
  );
  line.received = 8;
  assert.ok((await read(admin, changed)).some((row) => row.opId === line.opId));
  open.cancelledAt = new Date().toISOString();
  assert.ok(
    !(await read(admin, changed)).some((row) => row.workOrderId === open.id),
  );
});
