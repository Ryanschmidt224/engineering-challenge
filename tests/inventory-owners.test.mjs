import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { changeProductionSettings } from "../functions/api/replenishment.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import { changeCustomerOrder } from "../functions/api/customer-orders.js";

const action = "setManufacturingOwners";
const uuid = () => crypto.randomUUID();
const part = (partId, expectedOwnerId = null) => ({ partId, expectedOwnerId });
const product = (productId, expectedOwnerId = null) => ({
  productId,
  expectedProductRevision: 1,
  expectedOwnerId,
});

async function fixture(t) {
  const f = await engineFixture();
  const {
    db,
    env,
    owner: { id: ownerId },
  } = f;
  t.after(() => db.close());
  const refreshPeople = () => readDirectory(env, ownerId);
  const directory = await refreshPeople();
  const identity = {
    admin: true,
    userId: ownerId,
    ownerId,
    personId: directory.ownerPersonId,
    directory,
    refreshPeople,
  };
  const team = { ...directory, actorName: "Operator" };
  const person = (name) => team.people.find((p) => p.name === name).id;
  const read = () => loadInventory(db, ownerId);
  const apply = async (state, cmd, now, revisions) => {
    if (cmd.action === "saveItem") return applyInventory(state, cmd, team, now);
    if (cmd.action === "recordCustomerOrder")
      return changeCustomerOrder(state, cmd, team, now);
    return changeProductionSettings(
      db,
      identity,
      state,
      cmd,
      team,
      now,
      revisions,
    );
  };
  const write = async (command, concurrent) =>
    commitInventory(
      db,
      identity,
      {
        action,
        personId: person("Wes"),
        operationId: uuid(),
        expectedRevision: (await read()).revision,
        ...command,
      },
      async (...args) => {
        const result = await apply(...args);
        await concurrent?.();
        return result;
      },
    );
  const keyFor = (itemId, projectId = f.projectId) =>
    db.sqlite
      .prepare(
        "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
      )
      .get(projectId, itemId).part_id;
  const add = async (name) => keyFor((await f.add(name)).itemId);
  return { ...f, read, write, identity, keyFor, add, person };
}

test("one guarded write assigns hundreds of parts and its receipt safely replays", async (t) => {
  const { db, projectId, read, write, person } = await fixture(t);
  const insert = db.sqlite
    .prepare(`INSERT INTO engine_items(id,project_id,name,part_number,kind,source,fields,created_at)
    VALUES (?,?,'Cover',?,'part','custom','{}',?)`);
  for (let i = 0; i < 201; i++)
    insert.run(uuid(), projectId, "PR-" + i, new Date().toISOString());
  const ids = db.sqlite
    .prepare("SELECT part_id FROM engine_company_parts WHERE storage_id=?")
    .all(projectId)
    .map((row) => row.part_id);
  assert.equal(ids.length, 201);
  const request = {
    targets: ids.slice(0, 200).map((id) => part(id)),
    operationId: uuid(),
    expectedRevision: (await read()).revision,
  };
  const original = db.batch.bind(db);
  const sizes = [];
  db.batch = async (statements) => {
    sizes.push(statements.length);
    return original(statements);
  };
  const result = await write(request);
  assert.equal(sizes.at(-1), 3);
  assert.equal(result.changedCount, 200);
  assert.deepEqual(await write(request), result);
  const saved = await read();
  assert.equal(saved.manufacturingOwners.length, 200);
  assert.ok(
    saved.manufacturingOwners.every(
      (row) => row.personId === person("Wes") && row.partId !== ids.at(-1),
    ),
  );
  const first = saved.manufacturingOwners.find((row) => row.partId === ids[0]);
  assert.equal(
    (await write({ targets: [part(ids[0], person("Wes")), part(ids.at(-1))] }))
      .changedCount,
    1,
  );
  assert.deepEqual(
    (await read()).manufacturingOwners.find((row) => row.partId === ids[0]),
    first,
  );
  await assert.rejects(write({ ...request, operationId: uuid() }), {
    status: 409,
  });
  await assert.rejects(write({ ...request, personId: person("Wyatt") }), {
    status: 409,
  });
});

test("bulk commands reject invalid people, stale selections and unavailable parts without moving any other row", async (t) => {
  const { db, read, write, add, identity, person, projectId } =
    await fixture(t);
  const a = await add("A"),
    b = await add("B");
  await write({ targets: [part(a)] });
  const before = await read();
  for (const targets of [
    [],
    [part(b), part(b)],
    [part(b), { partId: a }],
    [null],
    [part(b), { ...part(a), ...product("double") }],
  ]) {
    await assert.rejects(write({ targets }), { status: 400 });
  }
  await assert.rejects(
    write({ targets: [part(b), part(a)], personId: person("Wyatt") }),
    { status: 409 },
  );
  await assert.rejects(write({ targets: [part(b), part("c".repeat(32))] }), {
    status: 404,
  });
  await assert.rejects(write({ targets: [part(b)], personId: "" }), {
    status: 400,
  });
  const archived = uuid();
  identity.directory.people.push({
    id: archived,
    name: "Former",
    archived: true,
  });
  await assert.rejects(write({ targets: [part(b)], personId: archived }), {
    status: 400,
  });
  await assert.rejects(
    write({ targets: [part(b)] }, () =>
      db.sqlite
        .prepare("UPDATE engine_projects SET revision=? WHERE id=?")
        .run(uuid(), projectId),
    ),
    { status: 409 },
  );
  await assert.rejects(
    write({ targets: [part(b)] }, () =>
      db.sqlite
        .prepare("UPDATE website_settings SET revision=? WHERE id='global'")
        .run(uuid()),
    ),
    { status: 409 },
  );
  identity.refreshPeople = async () => ({ revision: uuid() });
  await assert.rejects(write({ targets: [part(b)] }), { status: 409 });
  assert.deepEqual(await read(), before);
});

test("Workshop and numbered selections commit together and guard the unique import during transfer", async (t) => {
  const f = await fixture(t);
  const { db, write, read, person, keyFor } = f;
  await initializeWorkshop(db);
  db.sqlite
    .exec(`INSERT INTO workshop_families(id,name) VALUES('catalog','Catalog');
    INSERT INTO workshop_products(id,family_id,name) VALUES('bolt','catalog','Bolt'),('screw','catalog','Screw')`);
  const a = await f.add("Plate");
  await assert.rejects(
    write({
      targets: [part(a), { ...product("bolt"), expectedProductRevision: 2 }],
    }),
    { status: 409 },
  );
  assert.equal((await read()).manufacturingOwners.length, 0);
  const first = await write({
    targets: [part(a), product("bolt"), product("screw")],
  });
  assert.equal(first.changedCount, 3);
  const place = async (prefix) => {
    const target = await destination(f, f.owner, prefix);
    const { itemId } = ok(
      await target.call("/workshop-items", "POST", {
        selection: {
          familyId: "catalog",
          productId: "bolt",
          expectedProductRevision: 1,
          expectedFamilyRevision: 1,
        },
      }),
    );
    return keyFor(itemId, target.projectId);
  };
  const b = await place("B1");
  const old = person("Wes");
  assert.equal(
    (await read()).manufacturingOwners.find((row) => row.partId === b).personId,
    old,
  );
  await assert.rejects(
    write({
      targets: [part(a, old), product("bolt")],
      personId: person("Wyatt"),
    }),
    { status: 409 },
  );
  await assert.rejects(
    write(
      { targets: [part(a, old), part(b, old)], personId: person("Wyatt") },
      () => place("B2"),
    ),
    { status: 409 },
  );
  const updated = await read();
  assert.equal(updated.revision, first.revision);
  assert.ok(updated.manufacturingOwners.every((row) => row.personId === old));
  assert.equal(
    updated.manufacturingOwners.filter((row) => row.productId === "bolt")
      .length,
    1,
  );
  assert.equal(updated.items.length, 0);
});

test("assigning a bulk owner releases eligible demand once and preserves the operator on work already issued", async (t) => {
  const f = await fixture(t);
  const { call, write, read, keyFor, person, projectId } = f;
  const extra = await f.add("Mount");
  const { itemId, occurrenceId } = ok(
    await call("/items", "POST", {
      details: { name: "Housing", fields: { supply: "made" } },
    }),
  );
  const partId = keyFor(itemId);
  const op = {
    id: uuid(),
    title: "Inspect",
    source: "in-house",
    details: [],
    assignee: "Ryan",
    assigneeId: person("Ryan"),
  };
  const path = "/items/" + itemId;
  ok(
    await call(path + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [op],
        builds: [],
        quantity: null,
        rate: null,
      },
    }),
  );
  const { releaseId } = ok(
    await call(path + "/releases", "POST", {
      occurrenceId,
      fileIds: [],
      whatChanged: "Initial revision",
      whyChanged: "Manufacture this part.",
    }),
  );
  ok(
    await call(path + "/approvals", "POST", {
      releaseId,
      opId: op.id,
      status: "unchanged",
      participantId: person("Ryan"),
    }),
  );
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
  await write({
    action: "recordCustomerOrder",
    stockId,
    source: "internal",
    quantity: 6,
    name: "Shop",
    reference: "DEMO",
  });
  const before = await read();
  assert.equal(before.workOrders.length, 0);
  assert.match(before.replenishment[0].reason, /owner/i);
  const receipt = await write({ targets: [part(extra), part(partId)] });
  const [job] = (await read()).workOrders;
  assert.deepEqual(receipt.releasedWorkOrderIds, [job.id]);
  assert.equal(job.operations[0].assigneeId, person("Wes"));
  await write({
    targets: [part(partId, person("Wes")), part(extra, person("Wes"))],
    personId: person("Wyatt"),
  });
  const after = await read();
  assert.deepEqual(after.workOrders, [job]);
  assert.deepEqual(after.items, before.items);
});
