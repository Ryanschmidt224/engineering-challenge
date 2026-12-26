import assert from "node:assert/strict";
import { test } from "node:test";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { projectSelectionUses } from "../functions/api/project-selection-uses.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import { placementItem } from "../functions/api/item-library-use.js";
import { ownedProject } from "../functions/api/project-state.js";
import { projectDuties } from "../functions/api/project-duties.js";
import { libraryDirectory } from "../functions/api/item-library.js";
import { resolveCompanyPart } from "../functions/api/company-parts.js";
import { companySources } from "../functions/api/company-sources.js";
import {
  inventorySource,
  resolveProductionStock,
} from "../functions/api/inventory-source.js";
import { projectDemand } from "../functions/api/project-demand.js";
import { routeCandidates } from "../functions/api/route-orders.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { listTasks, updateTask } from "../functions/api/tasks.js";

const id = () => crypto.randomUUID();
const find = (rows, item) => rows.find((row) => row.itemId === item.itemId);
const setup = async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  return {
    ...f,
    read: () => libraryDirectory(f.db, f.owner.id),
    // Isolate directory behavior from the separate collection import tests.
    migrate: () =>
      f.db.sqlite
        .prepare(
          "INSERT INTO engine_parts_owners(owner_id,migrated_at,report) VALUES(?,?,?)",
        )
        .run(f.owner.id, new Date().toISOString(), "{}"),
  };
};
const source = (f, item, parent, quantity) => ({
  sourceProjectId: f.projectId,
  sourceItemId: item.itemId,
  sourceOccurrenceId: item.occurrenceId,
  ...(parent && { parentId: parent.occurrenceId, autoAssembly: true }),
  build: { quantity },
});

test("migration keeps one original and uses only real BOM parents across storage boundaries", async (t) => {
  const f = await setup(t);
  const other = await destination(f);
  const stranger = await destination(f, { id: "unrelated-owner" });
  const frame = await f.add("Frame", { assembly: true, quantity: 7 });
  const bolt = await f.add("Bolt", { parent: frame.occurrenceId, quantity: 3 });
  const pin = await f.add("Locating pin");
  const bracket = ok(
    await other.call("/items", "POST", {
      details: { name: "Bracket", is_assembly: true },
    }),
  );
  const rootPin = ok(await other.use(source(f, bolt, null, 6)));
  const nested = ok(await other.use(source(f, bolt, bracket, 2)));
  const before = await f.read();
  assert.equal(before.projects.length, 2);
  assert.equal(find(before.items, bolt).uses.length, 3);
  f.migrate();
  const after = await f.read();
  assert.notEqual(after.libraryRevision, before.libraryRevision);
  assert.equal(after.partsOnly, true);
  assert.deepEqual(after.projects, []);
  assert.deepEqual(
    after.items.map((row) => [row.partId, row.part_number]).sort(),
    before.items.map((row) => [row.partId, row.part_number]).sort(),
  );
  assert.ok(
    after.items.every(
      (row) =>
        row.standalone && !row.sourceProjectName && row.destinationRevision,
    ),
  );
  const parent = find(after.items, frame),
    second = find(after.items, bracket),
    original = find(after.items, bolt);
  assert.deepEqual(parent.uses, []);
  assert.deepEqual(second.uses, []);
  assert.deepEqual(parent.components, [
    { partId: original.partId, quantity: 3, unit: "pcs" },
  ]);
  assert.deepEqual(second.components, [
    { partId: original.partId, quantity: 2, unit: "pcs" },
  ]);
  assert.deepEqual(
    original.uses
      .map((row) => [row.parentPartId, row.effectiveQuantity])
      .sort(),
    [
      [parent.partId, 3],
      [second.partId, 2],
    ].sort(),
  );
  assert.equal(
    original.uses.find((row) => row.parentPartId === second.partId)
      .occurrenceId,
    nested.occurrenceId,
  );
  assert.ok(
    !original.uses.some((row) => row.occurrenceId === rootPin.occurrenceId),
  );
  const resolved = await resolveCompanyPart(f.db, f.owner.id, original.partId);
  assert.equal(resolved.projectId, f.projectId);
  assert.equal(resolved.occurrenceId, bolt.occurrenceId);
  const company = await companySources(f.db, f.owner.id);
  assert.deepEqual(company.projects, []);
  assert.deepEqual(
    find(company.parts, bolt)
      .uses.map((row) => row.name)
      .sort(),
    ["Bracket", "Frame"],
  );
  for (const state of [ok(await f.call("/state")), await other.state()]) {
    assert.equal(state.librarySpace, true);
    assert.equal(state.partsOnly, true);
    assert.ok(
      find(state.libraryItems, bolt).uses.every((use) => use.parentPartId),
    );
  }
  const untouched = await stranger.state();
  assert.equal(untouched.librarySpace, false);
  assert.ok(!untouched.partsOnly);
  assert.equal((await other.use(source(f, pin, null, 1))).status, 409);
  ok(await f.call("/library-items", "POST", source(f, pin, frame, 4)));
  ok(await other.use(source(f, pin, bracket, 5)));
  const updated = find((await f.read()).items, pin);
  assert.equal(updated.occurrenceId, pin.occurrenceId);
  assert.equal(updated.uses.length, 2);
  assert.equal(
    (await resolveCompanyPart(f.db, f.owner.id, updated.partId)).occurrenceId,
    pin.occurrenceId,
  );
});

test("project quantities leave demand while a stock shortage still uses the same assembly BOM", async (t) => {
  const f = await setup(t);
  const top = await f.add("Machine", { assembly: true, quantity: 5 });
  const child = await f.add("Bearing", {
    parent: top.occurrenceId,
    quantity: 3,
    fields: { supply: "purchased" },
  });
  const demand = (state) => projectDemand(f.db, f.owner.id, state);
  assert.equal(find(await demand(), child).quantity, 15);
  f.migrate();
  assert.deepEqual(await demand(), []);
  const { items } = await f.read();
  const part = find(items, child);
  const item = await inventorySource(f.db, f.owner.id, {
    projectId: f.projectId,
    itemId: child.itemId,
  });
  assert.equal(item.sku, part.part_number);
  assert.equal(item.standalone, true);
  assert.equal(item.quantity, 1);
  const state = {
    items: [
      {
        id: id(),
        partId: find(items, top).partId,
        projectId: f.projectId,
        itemId: top.itemId,
        unit: "pcs",
        onHand: 0,
        minStock: 1,
        targetStock: 2,
      },
    ],
    orders: [],
    workOrders: [],
    batches: [],
  };
  const shortage = await demand(state);
  assert.equal(shortage.length, 1);
  assert.equal(shortage[0].quantity, 6);
  assert.equal(shortage[0].partId, part.partId);
  assert.equal(shortage[0].stockDemand, true);
  assert.equal(shortage[0].projectName, "Parts");
});

test("conversion stops implicit routing tasks and vendor orders but keeps released work", async (t) => {
  const f = await setup(t);
  const part = await f.add("Housing", { quantity: 6 });
  const { partId } = find((await f.read()).items, part);
  const directory = await readDirectory(f.env, f.owner.id);
  const identity = {
    admin: true,
    ownerId: f.owner.id,
    userId: f.owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const vendor = { id: id(), name: "Fixture Finishing" };
  directory.vendors.push(vendor);
  const op = () => ({
    id: id(),
    title: "Anodize",
    source: "outside",
    assignee: "Ryan",
    vendor: vendor.name,
    vendorId: vendor.id,
    details: [],
  });
  seedLegacyBuild(
    { ...f, itemId: part.itemId },
    { ...emptyManufacturing(), operations: [op()] },
  );
  const state = { orders: [], batches: [], workOrders: [], revision: id() };
  const tasks = async () => (await listTasks(f.db, identity, state)).tasks;
  const orders = async () =>
    (await routeCandidates(f.db, identity, state, f.projectId)).candidates;
  const previous = await tasks();
  assert.equal(previous.length, 1);
  assert.equal((await orders()).length, 1);
  f.migrate();
  assert.deepEqual(await tasks(), []);
  assert.deepEqual(await orders(), []);
  const task = previous[0];
  await assert.rejects(
    updateTask(f.db, identity, {
      expectedRevision: task.revision,
      operationId: id(),
      projectId: f.projectId,
      itemId: part.itemId,
      occurrenceId: part.occurrenceId,
      opId: task.opId,
      action: task.action,
    }),
    { status: 409 },
  );
  const job = {
    id: id(),
    number: "WO-1001",
    projectId: f.projectId,
    itemId: part.itemId,
    partId,
    occurrenceId: part.occurrenceId,
    quantity: 4,
    unit: "pcs",
    operations: [op()],
  };
  state.workOrders.push(job);
  const released = await tasks();
  assert.equal(released.length, 1);
  assert.equal(released[0].workOrderId, job.id);
  assert.equal(released[0].fromParts, true);
  assert.equal(released[0].projectName, "Parts");
  const candidates = await orders();
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].quantity, 4);
  assert.equal(candidates[0].fromParts, true);
});

test("an unissued migrated component stays editable and a variant swap keeps the exact assembly position", async (t) => {
  const f = await setup(t);
  const frame = await f.add("Chassis", { assembly: true });
  const pad = await f.add("Pad", { parent: frame.occurrenceId, quantity: 4 });
  const also = ok(
    await f.call("/library-items", "POST", source(f, pad, null, 1)),
  );
  f.migrate();
  const project = await ownedProject(f.db, f.projectId, f.owner.id);
  assert.ok((await placementItem(f.db, project, pad.itemId)).editable);
  const variant = async (action, details = {}) =>
    ok(
      await f.call("/items/" + pad.itemId + "/variants", "POST", {
        occurrenceId: pad.occurrenceId,
        action,
        ...details,
      }),
    );
  await variant("enable");
  const wide = await variant("add", { label: "Large", dimensions: "35 mm" });
  const change = (placement) =>
    f.call("/switch-part", "POST", {
      itemId: pad.itemId,
      occurrenceId: placement.occurrenceId,
      sourceProjectId: wide.projectId,
      sourceItemId: wide.itemId,
      sourceOccurrenceId: wide.occurrenceId,
    });
  assert.equal((await change(also)).status, 400);
  const changed = ok(await change(pad));
  const row = ok(await f.call("/state")).occurrences.find(
    (row) => row.id === changed.occurrenceId,
  );
  assert.equal(row.parent_id, frame.occurrenceId);
  assert.equal(row.quantity, 4);
  const { items } = await f.read();
  assert.equal(find(items, pad).occurrenceId, also.occurrenceId);
  assert.equal(
    find(items, wide).uses[0].parentPartId,
    find(items, frame).partId,
  );
});

test("a previous workspace owner no longer inherits work or a stale handoff after conversion", async (t) => {
  const f = await setup(t);
  const directory = await readDirectory(f.env, f.owner.id);
  const ryan = directory.people.find((row) => row.name === "Ryan");
  f.db.sqlite
    .prepare("UPDATE engine_projects SET owner_name=? WHERE id=?")
    .run(ryan.name, f.projectId);
  const read = () => projectDuties(f.db, f.owner.id, ryan, null, directory);
  const before = await read();
  assert.equal(before.count, 1);
  f.migrate();
  assert.equal((await read()).count, 0);
  const guard = before.guards[0];
  assert.equal(
    (
      await f.db
        .prepare("SELECT " + guard.sql + " AS valid")
        .bind(...guard.values)
        .first()
    ).valid,
    0,
  );
});

test("catalog links target the real parent assembly and hide retired storage roots", async (t) => {
  const f = await setup(t);
  f.env.admin_password = "synthetic-catalog-secret";
  const login = await provisionTestAccount(
    new Request(engineOrigin + "/api/accounts", {
      method: "POST",
      headers: { origin: engineOrigin },
      body: JSON.stringify({
        action: "register",
        email: "parts-catalog@example.test",
        password: "synthetic-password",
      }),
    }),
    f.env,
    { role: "admin" },
  );
  const cookie = login.headers.get("set-cookie").split(";")[0];
  f.owner.id = (await login.json()).user.id;
  f.db.sqlite
    .prepare("UPDATE engine_projects SET owner_id=? WHERE id=?")
    .run(f.owner.id, f.projectId);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(
    "INSERT INTO workshop_families(id,name) VALUES('bearing','Bearing'); INSERT INTO workshop_products(id,family_id,name,mpn) VALUES('roller','bearing','Roller','RB-12')",
  );
  const drum = await f.add("Drum", { assembly: true });
  const bearing = ok(
    await f.call("/workshop-items", "POST", {
      selection: {
        familyId: "bearing",
        productId: "roller",
        expectedFamilyRevision: 1,
        expectedProductRevision: 1,
      },
    }),
  );
  const child = ok(
    await f.call("/library-items", "POST", source(f, bearing, drum, 2)),
  );
  const uses = () =>
    projectSelectionUses(
      new Request(engineOrigin + "/api/workshop", {
        headers: { origin: engineOrigin, cookie },
      }),
      f.env,
    );
  assert.equal((await uses()).length, 2);
  f.migrate();
  const after = await uses();
  assert.equal(after.length, 1);
  assert.equal(
    after[0].parent_part_id,
    find((await f.read()).items, drum).partId,
  );
  assert.equal(after[0].project_name, "Drum");
  assert.equal(after[0].occurrence_id, child.occurrenceId);
});

test("multiple original placements resolve the same source for stock planning and editing", async (t) => {
  const f = await setup(t);
  const frame = await f.add("Frame", { assembly: true });
  const item = await f.add("Pin", { parent: frame.occurrenceId });
  const root = ok(
    await f.call("/library-items", "POST", source(f, item, null, 1)),
  );
  ok(await f.call("/library-items", "POST", source(f, item, null, 2)));
  f.migrate();
  const editable = find((await f.read()).items, item);
  const stock = { projectId: f.projectId, itemId: item.itemId, unit: "pcs" };
  await resolveProductionStock(f.db, f.owner.id, { items: [stock] });
  assert.equal(editable.occurrenceId, root.occurrenceId);
  assert.equal(stock.productionOccurrenceId, editable.occurrenceId);
  assert.equal(
    (await resolveCompanyPart(f.db, f.owner.id, editable.partId)).occurrenceId,
    editable.occurrenceId,
  );
});
