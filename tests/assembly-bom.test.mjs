import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryPosition } from "../assets/work-order-stock.js";
import { projectDemand } from "../functions/api/project-demand.js";
import { supplyPlan } from "../functions/api/supply-plan.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { validateReorderSettings } from "../functions/api/inventory-source.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";
import { changeProductionSettings } from "../functions/api/replenishment.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { changeMaterials } from "../functions/api/work-materials.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import { ok } from "./helpers/project-destination.mjs";
import { fixture } from "./helpers/project-workspace.mjs";

const uuid = () => crypto.randomUUID();
async function shop(t) {
  const f = await fixture();
  const { db, projectId, owner, call } = f;
  t.after(() => db.close());
  const directory = await readDirectory(f.env, owner.id);
  const identity = {
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const read = () => loadInventory(db, owner.id);
  const plan = async () => {
    const state = await read();
    return supplyPlan(state, await projectDemand(db, owner.id, state));
  };
  const write = async (command) =>
    commitInventory(
      db,
      identity,
      {
        operationId: uuid(),
        expectedRevision: (await read()).revision,
        ...command,
      },
      async (state, cmd, now, revisions, features) => {
        const team = { ...directory, features, actorName: "Operator" };
        switch (cmd.action) {
          case "saveItem":
            await validateReorderSettings(
              db,
              owner.id,
              state,
              cmd.item,
              revisions,
            );
            return applyInventory(state, cmd, team, now);
          case "workMaterial":
            return changeMaterials(state, cmd, team, now);
          case "setReorderMaterial":
          case "setManufacturingOwner":
            return changeProductionSettings(
              db,
              identity,
              state,
              cmd,
              team,
              now,
              revisions,
            );
          case "recordCustomerOrder":
            return changeCustomerOrder(state, cmd, team, now);
          default:
            return applyWorkOrder(
              db,
              identity,
              state,
              cmd,
              team,
              now,
              revisions,
            );
        }
      },
    );
  const add = async (name, parentId, quantity = 1, details = {}) => {
    const { itemId, occurrenceId } = ok(
      await call("/items", "POST", {
        details: { name, ...details },
        parentId,
        build: { quantity },
      }),
    );
    const partId = db.sqlite
      .prepare(
        "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
      )
      .get(projectId, itemId).part_id;
    return { itemId, partId, occurrenceId, name };
  };
  const assembly = await add("Motor drive", null, 5, { is_assembly: true });
  const op = {
    id: uuid(),
    title: "Assemble",
    source: "in-house",
    details: [],
    assignee: "Ryan",
    assigneeId: identity.personId,
  };
  const path = "/items/" + assembly.itemId;
  const save = (workOrders) =>
    call(path + "/manufacturing", "PATCH", {
      occurrenceId: assembly.occurrenceId,
      plan: {
        workOrders,
        operations: [op],
        builds: [],
        quantity: null,
        rate: null,
      },
    });
  ok(await save(true));
  const track = async (part, initialQuantity, reorderQty = 0) =>
    (
      await write({
        action: "saveItem",
        item: {
          name: part.name,
          partId: part.partId,
          initialQuantity,
          reorderQty,
          unit: "pcs",
          location: "A",
        },
      })
    ).itemId;
  const release = (options = {}) =>
    write({
      action: "releaseWorkOrder",
      partId: assembly.partId,
      projectRevision: f.revision(),
      quantity: 2,
      ...options,
    });
  const approve = async (part = assembly) => {
    const url = "/items/" + part.itemId;
    const { releaseId } = ok(
      await call(url + "/releases", "POST", {
        occurrenceId: part.occurrenceId,
        fileIds: [],
        whatChanged: "Initial revision",
        whyChanged: "Build trial units.",
      }),
    );
    if (part === assembly)
      ok(
        await call(url + "/approvals", "POST", {
          releaseId,
          opId: op.id,
          status: "unchanged",
          participantId: identity.personId,
        }),
      );
    return releaseId;
  };
  return {
    add,
    approve,
    assembly,
    call,
    db,
    directory,
    plan,
    read,
    release,
    save,
    track,
    write,
  };
}

test("assembly release reserves direct components once and keeps issue and receipt atomic on retry", async (t) => {
  const { add, assembly, call, read, release, save, track, write } =
    await shop(t);
  const parent = assembly.occurrenceId;
  assert.notEqual((await save(false)).status, 200);
  await assert.rejects(release(), /physical components/);
  const pin = await add("Pin", parent, 2);
  ok(
    await call("/items/" + pin.itemId + "/placements", "POST", {
      parentId: parent,
      build: { quantity: 1 },
    }),
  );
  await add("Bench tool", parent, 1, { is_tool: true });
  await add("Unused option", parent, 0);
  const bearing = await add("Bearing assembly", parent, 1, {
    is_assembly: true,
  });
  await add("Inner race", bearing.occurrenceId, 2);
  const pins = await track(pin, 12);
  await assert.rejects(release(), /Start tracking/);
  const bearings = await track(bearing, 3);
  await assert.rejects(release({ quantity: 4 }), /Waiting for/);
  await assert.rejects(
    release({ trackStock: false }),
    /Track finished assembly/,
  );
  const start = await read();
  assert.equal(start.workOrders.length, 0);
  assert.equal(start.items.length, 2);
  const cmd = { operationId: uuid(), expectedRevision: start.revision };
  const result = await release(cmd);
  assert.deepEqual(await release(cmd), result);
  const open = await read();
  const [job] = open.workOrders;
  const byStock = (state, id) => state.items.find((row) => row.id === id);
  assert.deepEqual(
    job.assembly.components.map((row) => [
      row.partId,
      row.required,
      row.isAssembly,
      row.revision,
    ]),
    [
      [pin.partId, 6, false, "A"],
      [bearing.partId, 2, true, "A"],
    ],
  );
  assert.equal(byStock(open, pins).onHand, 12);
  assert.equal(inventoryPosition(open, byStock(open, pins)).available, 6);
  const workOrderId = job.id;
  const advance = {
    action: "advanceWorkOrder",
    opId: job.operations[0].id,
    workOrderId,
  };
  const consume = {
    action: "workMaterial",
    workOrderId,
    stockId: pins,
    quantity: 1,
  };
  for (const kind of ["release", "require", "reserve"])
    await assert.rejects(write({ ...consume, kind }), /BOM is fixed/);
  await assert.rejects(write({ ...advance, transition: "complete" }), {
    status: 409,
  });
  await assert.rejects(
    write({
      ...advance,
      transition: "issue",
      inputs: [{ stockId: pins, lot: "P1" }],
    }),
    /lot or serial/,
  );
  assert.equal((await read()).revision, open.revision);
  await write({ ...consume, kind: "consume", lot: "P1" });
  const issue = {
    ...advance,
    transition: "issue",
    inputs: [
      { stockId: pins, lot: "P2" },
      { stockId: bearings, serials: ["B1", "B2"] },
    ],
    operationId: uuid(),
    expectedRevision: (await read()).revision,
  };
  assert.deepEqual(await write(issue), await write(issue));
  const issued = await read();
  assert.equal(byStock(issued, pins).onHand, 6);
  assert.equal(byStock(issued, bearings).onHand, 1);
  assert.equal(byStock(issued, job.stockId).onHand, 0);
  const finish = {
    ...advance,
    transition: "complete",
    good: 1,
    trace: { lot: "D1", inspection: "pass" },
    operationId: uuid(),
    expectedRevision: issued.revision,
  };
  assert.deepEqual(await write(finish), await write(finish));
  const done = await read();
  assert.equal(byStock(done, job.stockId).onHand, 1);
  assert.equal(done.workOrders[0].trace.lot, "D1");
  assert.equal(
    done.workOrders[0].materialHistory.filter((row) => row.kind === "consume")
      .length,
    3,
  );
});

test("automatic assembly lots honor the released BOM, manufacturing owner and remaining supply", async (t) => {
  const { add, approve, assembly, directory, read, track, write } =
    await shop(t);
  const pin = await add("Pivot", assembly.occurrenceId, 2);
  const released = await approve(pin);
  await approve();
  await add("New draft child", assembly.occurrenceId);
  const pins = await track(pin, 9);
  const stockId = await track(assembly, 0, 2);
  await assert.rejects(
    write({
      action: "setReorderMaterial",
      stockId,
      materialStockId: pins,
      perPiece: 2,
    }),
    /components on the BOM/,
  );
  const personId = directory.people.find((p) => p.name === "Wes").id;
  await write({
    action: "setManufacturingOwner",
    partId: assembly.partId,
    personId,
  });
  await write({
    action: "recordCustomerOrder",
    stockId,
    quantity: 4,
    source: "internal",
    name: "Shop",
    reference: "Test",
  });
  const state = await read();
  assert.equal(state.workOrders.length, 2);
  for (const job of state.workOrders) {
    assert.equal(job.operations[0].assigneeId, personId);
    assert.equal(job.assembly.components.length, 1);
    assert.equal(job.assembly.components[0].releaseId, released);
    assert.equal(job.materials[0].reserved, 4);
  }
  assert.equal(
    inventoryPosition(
      state,
      state.items.find((row) => row.id === pins),
    ).available,
    1,
  );
  assert.match(
    state.replenishment.find((row) => row.stockId === stockId).reason,
    /Waiting for/,
  );
});

test("supply planning uses stocked and in-process assemblies once across a nested BOM", async (t) => {
  const { assembly, add, track, plan, release } = await shop(t);
  const drive = await add("Drive", assembly.occurrenceId, 2, {
    is_assembly: true,
  });
  await add("Belt", drive.occurrenceId, 3);
  const needs = async () =>
    Object.fromEntries(
      (await plan()).map((row) => [
        row.name,
        [row.projectDemand, row.required, row.shortage],
      ]),
    );
  assert.deepEqual((await needs()).Belt, [30, 0, 30]);
  await track(drive, 5);
  await track(assembly, 1);
  const before = await needs();
  assert.deepEqual(before.Drive, [8, 0, 3]);
  assert.deepEqual(before.Belt, [9, 0, 9]);
  await release();
  const after = await needs();
  assert.deepEqual(after["Motor drive"], [5, 0, 2]);
  assert.deepEqual(after.Drive, [4, 4, 3]);
  assert.deepEqual(after.Belt, [9, 0, 9]);
});

test("assembly inputs retain the released Workshop product when the draft selection changes", async (t) => {
  const { db, assembly, call, write, release, approve, read } = await shop(t);
  await initializeWorkshop(db);
  db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('fasteners','Fasteners');
    INSERT INTO workshop_products(id,family_id,name,part_source) VALUES
      ('pin-a','fasteners','Pin A','purchased'),('pin-b','fasteners','Pin B','purchased');
  `);
  const selection = (productId) => ({
    familyId: "fasteners",
    productId,
    expectedFamilyRevision: 1,
    expectedProductRevision: 1,
  });
  const child = ok(
    await call("/workshop-items", "POST", {
      parentId: assembly.occurrenceId,
      selection: selection("pin-a"),
    }),
  );
  const track = async (productId) =>
    (
      await write({
        action: "saveItem",
        item: { name: productId, unit: "pcs", productId, initialQuantity: 6 },
      })
    ).itemId;
  const first = await track("pin-a");
  await track("pin-b");
  await release();
  await approve();
  ok(
    await call("/items/" + child.itemId + "/selection", "POST", {
      occurrenceId: child.occurrenceId,
      selection: selection("pin-b"),
      entryDetails: {
        whatChanged: "Alternate pin",
        whyChanged: "Availability",
      },
    }),
  );
  await release();
  const state = await read();
  assert.deepEqual(
    state.workOrders.map((job) => job.materials[0].stockId),
    [first, first],
  );
});

test("Planning an assembly makes soft claims without dispatching replenishment until release", async (t) => {
  const { assembly, add, directory, read, track, release, write } =
    await shop(t);
  const pin = await add("Pin", assembly.occurrenceId, 2);
  const pinId = await track(pin, 4, 2);
  await track(assembly, 0);
  await write({
    action: "setManufacturingOwner",
    partId: pin.partId,
    personId: directory.ownerPersonId,
  });
  const { plannedOrderId } = await release({ planned: true });
  const state = await read();
  const position = (state) =>
    inventoryPosition(
      state,
      state.items.find((row) => row.id === pinId),
    );
  assert.equal(state.workOrders.length, 0);
  assert.equal(state.replenishment.length, 0);
  assert.equal(position(state).softReserved, 4);
  assert.equal(position(state).available, 4);
  assert.equal(position(state).projected, 0);
  await write({ action: "releaseWorkOrder", plannedOrderId });
  const released = await read();
  assert.equal(released.workOrders.length, 1);
  assert.equal(position(released).softReserved, 0);
  assert.equal(position(released).available, 0);
  assert.equal(position(released).reserved, 4);
  assert.equal(position(released).projected, 0);
  assert.equal(
    released.replenishment.find((row) => row.stockId === pinId)?.quantity,
    2,
  );
});

test("an automatic top-up sizes the actual assembly and its reservations from the same rounded quantity", async (t) => {
  const { add, approve, assembly, directory, read, track, write } =
    await shop(t);
  const pin = await add("Hinge pin", assembly.occurrenceId, 2);
  await approve(pin);
  await approve();
  const pins = await track(pin, 16);
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      name: assembly.name,
      partId: assembly.partId,
      unit: "pcs",
      location: "A",
      initialQuantity: 3,
      minStock: 2,
      targetStock: 9,
      reorderQty: 1,
      orderMultiple: 4,
    },
  });
  const personId = directory.people.find((p) => p.name === "Wes").id;
  await write({
    action: "setManufacturingOwner",
    partId: assembly.partId,
    personId,
  });
  await write({
    action: "recordCustomerOrder",
    stockId,
    quantity: 1,
    source: "internal",
    name: "Shop",
    reference: "Trial",
  });
  const state = await read();
  assert.equal(state.workOrders.length, 1);
  const [job] = state.workOrders;
  assert.equal(job.quantity, 8);
  assert.equal(job.materials[0].stockId, pins);
  assert.equal(job.materials[0].reserved, 16);
  assert.equal(
    state.replenishment.some((row) => row.stockId === stockId && row.quantity),
    false,
  );
});
