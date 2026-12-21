import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import { orderTasks } from "../functions/api/inventory.js";
import { workspaceFeatures } from "../functions/api/workspace-features.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { saveTemplate } from "../functions/api/route-templates.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";

const uid = () => crypto.randomUUID();
const off = {
  showInventory: false,
  showProduction: false,
  showTeam: false,
  showPurchasing: false,
  automaticReplenishment: false,
};
const conflict = { status: 409 };

async function fixture(t) {
  const f = await engineFixture();
  const {
    db,
    env,
    owner: { id: ownerId },
  } = f;
  t.after(() => db.close());
  const directory = await readDirectory(env, ownerId);
  const buyerId = directory.ownerPersonId;
  const identity = {
    ownerId,
    userId: ownerId,
    personId: buyerId,
    admin: true,
    directory,
  };
  const vendorId = uid();
  directory.vendors.push({ id: vendorId, name: "Supply house" });
  const features = (patch) =>
    db.sqlite
      .prepare(
        "UPDATE website_settings SET revision=?, value=json_patch(value,?) WHERE id='global'",
      )
      .run(uid(), JSON.stringify(patch));
  const read = () => loadInventory(db, ownerId);
  const write = async (command, concurrent) =>
    commitInventory(
      db,
      identity,
      {
        operationId: uid(),
        expectedRevision: (await read()).revision,
        ...command,
      },
      async (state, cmd, now, revisions, visible) => {
        const team = { ...directory, actorName: "Owner", features: visible };
        let result;
        if (cmd.action === "recordCustomerOrder")
          result = changeCustomerOrder(state, cmd, team, now);
        else if (cmd.action === "saveTemplate")
          result = saveTemplate(state, cmd, team, now);
        else if (cmd.action.endsWith("WorkOrder"))
          result = await applyWorkOrder(
            db,
            identity,
            state,
            cmd,
            team,
            now,
            revisions,
          );
        else result = applyInventory(state, cmd, team, now);
        concurrent?.();
        return result;
      },
    );
  const purchase = (stockId) =>
    write({
      action: "saveOrder",
      order: {
        vendorId,
        lines: [
          {
            stockId,
            description: "Outside service",
            quantity: 1,
            unit: "pcs",
            unitCents: 850,
          },
        ],
      },
    });
  const tasks = async () =>
    orderTasks(db, {
      ...identity,
      directory: { ...directory, features: await workspaceFeatures(db) },
    });
  return { ...f, buyerId, vendorId, features, read, write, purchase, tasks };
}

test("Simple Mode blocks stale inventory, order, assignment and automation writes without touching ledger history", async (t) => {
  const { features, read, write } = await fixture(t);
  const { itemId } = await write({
    action: "saveItem",
    item: { name: "Plate", unit: "pcs", initialQuantity: 7 },
  });
  const before = await read();
  const adjustment = {
    action: "adjust",
    itemId,
    delta: -1,
    reason: "Assembly",
  };
  await assert.rejects(
    write(adjustment, () => features(off)),
    conflict,
  );
  for (const action of [
    "adjust",
    "startTracking",
    "saveItem",
    "saveOrder",
    "releaseWorkOrder",
    "advanceWorkOrder",
    "workMaterial",
    "recordCustomerOrder",
    "setManufacturingOwners",
    "setReorderMaterial",
    "recheckReplenishment",
    "saveRouteOrder",
    "advanceBatch",
  ]) {
    await assert.rejects(write({ ...adjustment, action }), {
      status: 409,
      message: /Website settings/,
    });
  }
  assert.deepEqual(await read(), before);
  features({ showInventory: true });
  await write(adjustment);
  const after = await read();
  assert.equal(after.items[0].onHand, 6);
  assert.equal(after.movements.length, 2);
  assert.deepEqual(after.movements[0], before.movements[0]);
});

test("Purchasing can operate alone while inventory-linked receipts wait for inventory to resume", async (t) => {
  const { features, read, write, purchase, buyerId, tasks } = await fixture(t);
  features({ showTeam: false });
  const { itemId } = await write({
    action: "saveItem",
    item: { name: "Guide", unit: "pcs", initialQuantity: 4 },
  });
  const { orderId } = await purchase(itemId);
  const draft = (await read()).orders[0];
  features({ showInventory: false });
  await assert.rejects(
    write({
      action: "saveOrder",
      order: { ...draft, lines: [{ ...draft.lines[0], stockId: "" }] },
    }),
    { status: 409, message: /Inventory/ },
  );
  assert.deepEqual((await read()).orders[0], draft);
  features({ showInventory: true });
  await write({ action: "place", orderId });
  const before = await read();
  const receive = {
    action: "receive",
    orderId,
    lines: [{ lineId: before.orders[0].lines[0].id, quantity: 1 }],
  };
  features({ ...off, showPurchasing: true });
  assert.deepEqual(await tasks(), []);
  await assert.rejects(write(receive), { status: 409, message: /Inventory/ });
  assert.deepEqual(await read(), before);
  const service = await purchase("");
  await write({ action: "place", orderId: service.orderId });
  assert.deepEqual(
    (await tasks()).map((task) => task.itemId),
    [service.orderId],
  );
  const saved = await read();
  assert.equal(saved.orders[1].buyerId, buyerId);
  assert.deepEqual(saved.items, before.items);
  features({ showInventory: true });
  assert.equal((await tasks()).length, 2);
  await write(receive);
  assert.equal((await read()).items[0].onHand, 5);
});

test("Turning off automation pauses drafts and preserves existing stock setup across hidden fields", async (t) => {
  const { features, read, write, buyerId, vendorId } = await fixture(t);
  const { itemId } = await write({
    action: "saveItem",
    item: {
      name: "Screw",
      unit: "pcs",
      initialQuantity: 10,
      minStock: 5,
      purchaseQty: 5,
      unitCents: 100,
      vendorId,
      buyerId,
    },
  });
  features({ automaticReplenishment: false });
  const adjust = {
    action: "adjust",
    itemId,
    delta: -5,
    reason: "Prototype assembly",
  };
  await write(adjust);
  assert.equal((await read()).orders.length, 0);
  features({ showPurchasing: false, showTeam: false });
  await write({
    action: "saveItem",
    item: {
      id: itemId,
      name: "Screw",
      unit: "pcs",
      minStock: 5,
      notes: "New note",
    },
  });
  const current = await read();
  assert.equal(current.items[0].purchaseQty, 5);
  assert.equal(current.items[0].buyerId, buyerId);
  assert.equal(current.items[0].vendorId, vendorId);
  assert.equal(current.items[0].unitCents, 100);
  features({ showPurchasing: true, automaticReplenishment: true });
  assert.deepEqual(await read(), current);
  await write({ ...adjust, delta: -1 });
  const saved = await read();
  assert.equal(saved.orders.length, 1);
  assert.equal(saved.orders[0].buyerId, buyerId);
  assert.equal(saved.orders[0].status, "draft");
});

test("Solo production can release an untracked job even when stock existed before pausing inventory", async (t) => {
  const f = await fixture(t);
  const { projectId, read, write, features, buyerId } = f;
  const { itemId, occurrenceId } = await f.add("Housing", {
    fields: { supply: "made" },
  });
  const result = await f.call("/items/" + itemId + "/manufacturing", "PATCH", {
    occurrenceId,
    plan: {
      workOrders: true,
      builds: [],
      operations: [
        {
          id: uid(),
          source: "in-house",
          title: "Turn",
          assignee: "Wes",
          details: [],
        },
      ],
    },
  });
  assert.equal(result.status, 200);
  const release = {
    action: "releaseWorkOrder",
    projectId,
    itemId,
    occurrenceId,
    projectRevision: f.revision(),
    quantity: 1,
  };
  await write(release);
  const before = await read();
  assert.ok(before.workOrders[0].stockId);
  features({ ...off, showProduction: true });
  await write(release);
  const [tracked, manual] = (await read()).workOrders;
  assert.equal(manual.operations[0].assigneeId, buyerId);
  assert.equal(manual.stockId, "");
  const finish = (job) =>
    write({
      action: "advanceWorkOrder",
      workOrderId: job.id,
      opId: job.operations[0].id,
      transition: "complete",
    });
  await assert.rejects(finish(tracked), { status: 409, message: /Inventory/ });
  await finish(manual);
  const after = await read();
  assert.ok(after.workOrders[1].completedAt);
  assert.deepEqual(after.workOrders[0], before.workOrders[0]);
  assert.deepEqual(after.items, before.items);
  assert.deepEqual(after.movements, before.movements);
});

test("Solo replenishment waits for activation and a stock event before releasing work", async (t) => {
  const f = await fixture(t);
  const { projectId, read, write, features, buyerId } = f;
  const { itemId, occurrenceId } = await f.add("Housing", {
    fields: { supply: "made" },
  });
  const partId = f.db.sqlite
    .prepare(
      "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    )
    .get(projectId, itemId).part_id;
  const path = "/items/" + itemId;
  const op = {
    id: uid(),
    source: "in-house",
    title: "Inspect",
    assignee: "Ryan",
    assigneeId: buyerId,
    details: [],
  };
  const saved = await f.call(path + "/manufacturing", "PATCH", {
    occurrenceId,
    plan: { workOrders: true, operations: [op], builds: [] },
  });
  assert.equal(saved.status, 200);
  const release = await f.call(path + "/releases", "POST", {
    occurrenceId,
    fileIds: [],
    whatChanged: "Initial revision",
    whyChanged: "Manufacture this part.",
  });
  assert.equal(release.status, 200);
  const approval = await f.call(path + "/approvals", "POST", {
    releaseId: release.result.releaseId,
    opId: op.id,
    status: "unchanged",
    participantId: buyerId,
  });
  assert.equal(approval.status, 200, JSON.stringify(approval.result));
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      projectId,
      itemId,
      partId,
      name: "Housing",
      unit: "pcs",
      initialQuantity: 10,
      minStock: 4,
      reorderQty: 4,
      made: true,
    },
  });
  features({ automaticReplenishment: false, showTeam: false });
  const demand = {
    action: "recordCustomerOrder",
    stockId,
    source: "internal",
    quantity: 6,
    name: "Shop",
    reference: "DEMO",
  };
  await write(demand);
  const paused = await read();
  assert.equal(paused.workOrders.length, 0);
  assert.equal(paused.customerOrders.length, 1);
  features({ automaticReplenishment: true });
  assert.deepEqual(await read(), paused);
  await write({ ...demand, quantity: 1, reference: "DEMO2" });
  const active = await read();
  assert.equal(
    active.workOrders.length,
    1,
    JSON.stringify(active.replenishment),
  );
  assert.equal(active.workOrders[0].operations[0].assigneeId, buyerId);
  features({ showProduction: false });
  await assert.rejects(write({ ...demand, reference: "DEMO3" }), conflict);
  await write({
    action: "adjust",
    itemId: stockId,
    delta: -3,
    reason: "Correction",
  });
  assert.deepEqual((await read()).workOrders, active.workOrders);
});

test("In-house templates remain available without purchasing or inventory, while linked steps wait", async (t) => {
  const { features, read, write, vendorId } = await fixture(t);
  const step = { id: uid(), label: "Cut", kind: "work" };
  const save = (steps, extra = {}) =>
    write({
      action: "saveTemplate",
      template: { id: uid(), name: "In-house", steps, ...extra },
    });
  features({ showInventory: false, showPurchasing: false });
  await save([step]);
  const before = await read();
  await assert.rejects(save([step], { vendorId }), {
    status: 409,
    message: /Purchasing/,
  });
  await assert.rejects(save([step, { ...step, id: uid(), kind: "buy" }]), {
    status: 409,
    message: /Purchasing/,
  });
  await assert.rejects(save([step, { ...step, id: uid(), kind: "stock" }]), {
    status: 409,
    message: /Inventory/,
  });
  features({ showTeam: false });
  await assert.rejects(save([step]), { status: 409, message: /Team/ });
  assert.deepEqual(await read(), before);
});

test("Outside jobs create no draft with automation off, and service POs wait for linked stock", async (t) => {
  const f = await fixture(t);
  const { projectId, features, read, write, buyerId } = f;
  const { itemId, occurrenceId } = await f.add("Bracket", {
    fields: { supply: "made" },
  });
  const op = {
    id: uid(),
    source: "outside",
    title: "Anodize",
    vendor: "Supply house",
    assignee: "Wes",
    partCost: 5,
    details: [],
  };
  const saved = await f.call("/items/" + itemId + "/manufacturing", "PATCH", {
    occurrenceId,
    plan: { workOrders: true, builds: [], operations: [op] },
  });
  assert.equal(saved.status, 200);
  const release = {
    action: "releaseWorkOrder",
    projectId,
    itemId,
    occurrenceId,
    projectRevision: f.revision(),
    quantity: 1,
  };
  features({ showTeam: false, automaticReplenishment: false });
  await write(release);
  assert.equal((await read()).orders.length, 0);
  features({ automaticReplenishment: true, showPurchasing: false });
  await write(release);
  assert.equal((await read()).orders.length, 0);
  features({ showPurchasing: true });
  const { workOrderId } = await write(release);
  const active = await read();
  assert.equal(active.orders.length, 1);
  const [po] = active.orders;
  assert.equal(po.buyerId, buyerId);
  assert.equal(po.lines[0].workOrderId, workOrderId);
  assert.ok(!po.lines[0].stockId);
  const place = { action: "place", orderId: po.id };
  features({ showInventory: false });
  await assert.rejects(write(place), { status: 409, message: /Inventory/ });
  assert.deepEqual(await read(), active);
  features({ showInventory: true, showProduction: false });
  await assert.rejects(write(place), { status: 409, message: /Production/ });
  assert.deepEqual(await read(), active);
  features({ showProduction: true });
  await write(place);
  assert.equal((await read()).orders[0].status, "ordered");
});
