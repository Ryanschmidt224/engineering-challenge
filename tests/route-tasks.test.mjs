import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { specsFor } from "../assets/manufacturing/spec-model.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { listTasks, updateTask } from "../functions/api/tasks.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import { newStep } from "../assets/manufacturing/template-model.js";
import { saveTemplate } from "../functions/api/route-templates.js";
import { startBatch } from "../functions/api/route-batches.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import {
  advanceOrderTask,
  advanceRouteTask,
  draftBatchesTask,
  orderTasks,
} from "../functions/api/inventory.js";
import { managedOperations } from "../functions/api/route-tasks.js";

const id = () => crypto.randomUUID();
const step = (label, owner, kind = "work", place = "", note = "") => ({
  ...newStep(label, kind, place, note),
  owner,
});
const command = (task) => ({
  batchIds: [task.batchId],
  action: "advanceBatch",
  expectedRevision: task.revision,
  operationId: id(),
});
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const { db, env, owner, projectId, itemId } = f;
  const directory = await readDirectory(env, owner.id);
  directory.vendors.push({ id: id(), name: "Coatings shop" });
  const admin = {
    directory,
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
  };
  // Assignment still matters when both operators have the same grants.
  for (const person of directory.people)
    person.departments = ["Machining", "Purchasing"];
  const member = (name) => ({
    ...admin,
    userId: name + "-user",
    personId: directory.people.find((p) => p.name === name).id,
    admin: false,
  });
  const wes = member("Wes"),
    wyatt = member("Wyatt");
  const tasks = async (who = admin) => (await listTasks(db, who)).tasks;
  async function start(steps, extra = {}) {
    const template = {
      id: id(),
      name: "Anodize",
      steps,
      vendorId: directory.vendors[0].id,
    };
    const { revision } = await commitInventory(
      db,
      admin,
      {
        action: "saveTemplate",
        template,
        operationId: id(),
        expectedRevision: (await loadInventory(db, owner.id)).revision,
      },
      (state, cmd, now) => saveTemplate(state, cmd, directory, now),
    );
    const { batchId } = await commitInventory(
      db,
      admin,
      {
        action: "startBatch",
        templateId: template.id,
        projectId,
        itemId,
        operationId: id(),
        expectedRevision: revision,
        quantity: 10,
        location: "A1",
        ...extra,
      },
      (state, cmd, now) => startBatch(db, admin, state, cmd, directory, now),
    );
    return batchId;
  }
  return { ...f, admin, wes, wyatt, tasks, start };
}

test("batch tasks use assigned IDs, protect other steps, and only post the final stock handoff once", async (t) => {
  const { db, admin, wes, wyatt, tasks, start } = await setup(t);
  await start([
    step(
      "Label batch",
      "Wes",
      "move",
      "B1 · Packed",
      "Bag the parts separately.",
    ),
    step("Private inspection", "Wyatt", "work", "", "Special instruction"),
    step("Put away", "Wes", "stock", "F2"),
  ]);
  const mine = await tasks(wes);
  assert.deepEqual(
    mine.map((task) => task.bucket),
    ["ready", "upcoming"],
  );
  assert.equal(mine[0].actionLabel, "Confirm on B1");
  assert.equal(mine[0].instructions, "Bag the parts separately.");
  assert.equal(mine[0].destination, "B1 · Packed");
  assert.equal(mine[0].location, "A1");
  assert.doesNotMatch(
    JSON.stringify(mine),
    /Wyatt|Private inspection|Special instruction|unitCents|stockId|onHand/,
  );
  const request = command(mine[0]);
  await assert.rejects(advanceRouteTask(db, wyatt, request), { status: 404 });
  const accepted = await advanceRouteTask(db, wes, request);
  assert.deepEqual(Object.keys(accepted).sort(), ["next", "revision"]);
  assert.equal(accepted.next, "");
  assert.deepEqual(await advanceRouteTask(db, wes, request), accepted);
  const [inspect] = await tasks(wyatt);
  assert.equal(inspect.location, "B1 · Packed");
  assert.equal(inspect.actionLabel, "Complete");
  await assert.rejects(advanceRouteTask(db, wes, command(inspect)), {
    status: 404,
  });
  await advanceRouteTask(db, wyatt, command(inspect));
  const putaway = (await tasks(wes))[1];
  assert.equal(putaway.actionLabel, "Confirm in F2");
  assert.notEqual(putaway.notificationId, mine[0].notificationId);
  const place = command(putaway);
  await advanceRouteTask(db, wes, place);
  await advanceRouteTask(db, wes, place);
  const { items, movements } = await loadInventory(db, admin.ownerId);
  assert.equal(items[0].onHand, 10);
  assert.equal(movements.length, 1);
  assert.ok((await tasks(wes)).every((task) => task.bucket === "completed"));
});

test("starting a linked batch replaces its manual action and prevents reopening its prerequisite", async (t) => {
  const { db, admin, itemId, projectId, tasks, start } = await setup(t);
  const op = (title) => ({
    id: id(),
    title,
    source: "in-house",
    assignee: "Ryan",
    details: [],
  });
  const plan = {
    ...emptyManufacturing(),
    operations: [op("Mill"), op("Pack"), op("Inspect")],
  };
  seedLegacyBuild({ db, projectId, itemId }, plan);
  const [mill, pack] = await tasks();
  const manual = (task, action, revision = task.revision) =>
    updateTask(db, admin, {
      projectId,
      itemId,
      opId: task.opId,
      occurrenceId: task.occurrenceId,
      operationId: id(),
      expectedRevision: revision,
      action,
    });
  await manual(mill, "complete");
  await start([step("Pack the lot", "Wes")], { opId: pack.opId });
  const list = await tasks();
  assert.equal(
    list.some((task) => task.opId === pack.opId),
    false,
  );
  const previous = list.find((task) => task.opId === mill.opId);
  assert.equal(previous.undoLabel, "");
  await assert.rejects(manual(previous, "undo"), { status: 409 });
  await assert.rejects(manual(pack, "complete", previous.revision), {
    status: 409,
  });
  await advanceRouteTask(db, admin, command(list.find((task) => task.batchId)));
  assert.equal(
    (await tasks()).find((task) => task.title === "Inspect").action,
    "complete",
  );
});

test("tasks follow the original placement and retain both driver's confirmations", async (t) => {
  const { db, wes, call, itemId, tasks, start } = await setup(t);
  const batchId = await start([
    step("Drive to vendor", "Wes", "deliver"),
    step("Anodize", "Ryan", "ready"),
    step("Return", "Wes", "pickup", "D1"),
  ]);
  const before = (await tasks(wes))[0];
  assert.equal(before.actionLabel, "Start delivery");
  await advanceRouteTask(db, wes, command(before));
  const driving = (await tasks(wes))[0];
  assert.equal(driving.actionLabel, "Confirm delivery");
  assert.notEqual(driving.notificationId, before.notificationId);
  assert.equal(driving.destination, "Coatings shop");
  await advanceRouteTask(db, wes, command(driving));
  const next = (await tasks()).find((x) => x.bucket === "ready");
  assert.equal(next.actionLabel, "Vendor says ready");
  assert.equal(next.location, "Coatings shop");
  assert.equal(
    (
      await call("/items/" + itemId + "/placements", "POST", {
        build: { quantity: 2 },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("/occurrences/" + before.occurrenceId + "/archive", "POST"))
      .status,
    200,
  );
  assert.equal(
    (await tasks()).filter((task) => task.batchId === batchId).length,
    0,
  );
});

test("a restricted buyer can draft and place a single PO for their own ready lots only, without reading or setting prices", async (t) => {
  const { db, admin, wes, wyatt, tasks, start, call, itemId, projectId } =
    await setup(t);
  const second = await call("/items", "POST", { details: { name: "Locator" } });
  const planIds = [];
  for (const part of [itemId, second.result.itemId]) {
    const op = {
      id: id(),
      title: "Anodize",
      source: "outside",
      vendor: "Coatings shop",
      assignee: "Wes",
      partCost: 12.34,
      details: [],
    };
    const plan = { ...emptyManufacturing(), operations: [op] };
    seedLegacyBuild({ db, projectId, itemId: part }, plan);
    planIds.push(op.id);
  }
  const route = (buyer) => [
    step("Order", buyer, "buy"),
    step("Inspect", "Ryan", "paper"),
  ];
  const firstId = await start(route("Wes"), { opId: planIds[0] });
  const secondId = await start(route("Wes"), {
    itemId: second.result.itemId,
    opId: planIds[1],
  });
  const peerId = await start(route("Wyatt"));
  const vendorId = id();
  admin.directory.vendors.push({ id: vendorId, name: "Different shop" });
  const otherId = await start(route("Wes"), { vendorId });
  const ready = (await tasks(wes)).filter((r) => r.needsPO);
  assert.equal(ready.length, 3);
  assert.ok(ready.every((r) => r.action === "draftBatches"));
  const draft = {
    action: "draftBatches",
    batchIds: [firstId, secondId],
    operationId: id(),
    expectedRevision: ready[0].revision,
    buyerId: wyatt.personId,
    unitCents: 0,
    lines: [],
  };
  await assert.rejects(draftBatchesTask(db, wyatt, draft), { status: 404 });
  await assert.rejects(
    draftBatchesTask(db, wes, { ...draft, batchIds: [firstId, peerId] }),
    { status: 404 },
  );
  await assert.rejects(
    draftBatchesTask(db, wes, { ...draft, batchIds: [firstId, otherId] }),
    { status: 409 },
  );
  const saved = await draftBatchesTask(db, wes, draft);
  assert.deepEqual(await draftBatchesTask(db, wes, draft), saved);
  const { orders } = await loadInventory(db, admin.ownerId);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].buyerId, wes.personId);
  assert.deepEqual(
    orders[0].lines.map((l) => l.unitCents),
    [1234, 1234],
  );
  assert.deepEqual(
    (await tasks(wes)).filter((t) => t.needsPO).map((t) => t.batchId),
    [otherId],
  );
  const [purchase] = await orderTasks(db, wes);
  assert.equal(purchase.action, "place");
  assert.equal(purchase.lines.length, 2);
  assert.deepEqual(await orderTasks(db, wyatt), []);
  assert.doesNotMatch(
    JSON.stringify([ready, saved, purchase]),
    /unitCents|partCost|drawings|models|Wyatt|Ryan|Inspect/,
  );
  await advanceOrderTask(db, wes, {
    orderId: purchase.opId,
    action: "place",
    expectedRevision: saved.revision,
    operationId: id(),
  });
  assert.deepEqual(await orderTasks(db, wes), []);
  assert.equal(
    (await tasks()).filter((t) => t.title === "Inspect" && t.bucket === "ready")
      .length,
    2,
  );
});

test("a direct manufacturing PO controls only the linked outstanding lines", () => {
  const line = (projectId, received) => ({
    projectId,
    itemId: "item",
    opId: "op",
    quantity: 2,
    received,
  });
  const active = managedOperations({
    batches: [],
    orders: [
      {
        status: "partial",
        routeOrder: true,
        lines: [line("complete", 2), line("active", 1)],
      },
      { status: "cancelled", routeOrder: true, lines: [line("closed", 0)] },
    ],
  });
  assert.equal(active("complete", "item", "op"), false);
  assert.equal(active("active", "item", "op"), true);
  assert.equal(active("closed", "item", "op"), false);
});

test("My tasks warns an assigned buyer without disclosing private fields and rejects a stale linked PO", async (t) => {
  const { db, admin, wes, call, itemId, projectId, start } = await setup(t);
  const op = {
    id: id(),
    title: "Anodize",
    source: "outside",
    vendor: "Coatings shop",
    assignee: "Wes",
    partCost: 11,
    details: [],
    specs: specsFor("Anodize"),
  };
  const plan = { ...emptyManufacturing(), operations: [op] };
  seedLegacyBuild({ db, projectId, itemId }, plan);
  const update = async (color) => {
    const specs = op.specs.fields;
    specs.find((f) => f.label === "Color").value = color;
    Object.assign(
      specs.find((f) => f.label === "Finish"),
      { share: false, value: "Fixture B" },
    );
    const { project } = (await call("/state")).result;
    const res = await call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      { plan },
      { revision: project.revision },
    );
    assert.equal(res.status, 200, JSON.stringify(res.result));
  };
  await update("Blue");
  const batchId = await start(
    [step("Order", "Wes", "buy"), step("Receive", "Ryan", "paper")],
    { opId: op.id },
  );
  const { revision } = await loadInventory(db, admin.ownerId);
  const draft = await draftBatchesTask(db, wes, {
    action: "draftBatches",
    batchIds: [batchId],
    expectedRevision: revision,
    operationId: id(),
  });
  const [task] = await orderTasks(db, wes);
  assert.equal(task.unverified, true);
  assert.equal(task.action, "place");
  assert.doesNotMatch(JSON.stringify(task), /Fixture B|specState|Blue/);
  const { orders } = await loadInventory(db, admin.ownerId);
  assert.deepEqual(orders[0].lines[0].specs, [
    { label: "Color", value: "Blue" },
  ]);
  await update("Green");
  await assert.rejects(
    advanceOrderTask(db, wes, {
      orderId: task.opId,
      action: "place",
      expectedRevision: draft.revision,
      operationId: id(),
    }),
    { status: 409 },
  );
  assert.equal(
    (await loadInventory(db, admin.ownerId)).orders[0].status,
    "draft",
  );
});
