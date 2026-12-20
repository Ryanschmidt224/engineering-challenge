import assert from "node:assert/strict";
import test from "node:test";
import { companySources } from "../functions/api/company-sources.js";
import { createStandalone } from "../functions/api/item-library.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  return { ...f, read: () => companySources(f.db, f.owner.id) };
}

test("responsibilities use one original across repeated placements and pinned revisions", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Support");
  const target = await destination(f);
  const otherOwner = { id: "another-owner" };
  const foreign = await destination(f, otherOwner);
  ok(await foreign.call("/items", "POST", { details: { name: "Other part" } }));
  const { people } = await readDirectory(f.env, f.owner.id);
  const operator = people.find((person) => person.name === "Wyatt");
  const step = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    department: "Mill",
    assigneeId: operator.id,
    details: [],
  };
  const save = async (title) =>
    ok(
      await f.call("/items/" + part.itemId + "/manufacturing", "PATCH", {
        occurrenceId: part.occurrenceId,
        plan: {
          ...emptyManufacturing(),
          workOrders: true,
          operations: [
            { ...step, title },
            {
              id: crypto.randomUUID(),
              title: "",
              source: "outside",
              details: [],
            },
          ],
        },
      }),
    );
  await save("Mill");
  for (const quantity of [2, 7])
    ok(
      await target.use({
        sourceProjectId: f.projectId,
        sourceItemId: part.itemId,
        sourceOccurrenceId: part.occurrenceId,
        build: { quantity },
      }),
    );
  await save("Finish mill");
  const { projects, parts, operations } = await f.read();
  assert.equal(projects.length, 2);
  assert.equal(parts.length, 1);
  assert.equal(operations.length, 1);
  const project = projects.find((row) => row.projectId === f.projectId);
  assert.equal(project.ownerName, "Ryan");
  assert.equal(project.number, "P1001");
  assert.equal(project.projectRevision, f.revision());
  assert.equal(parts[0].itemId, part.itemId);
  assert.equal(parts[0].occurrenceId, part.occurrenceId);
  assert.equal(parts[0].revision, "A");
  assert.deepEqual(
    parts[0].uses.map((row) => row.number),
    ["P1001", "P1002"],
  );
  assert.equal(operations[0].operationId, step.id);
  assert.equal(operations[0].name, "Finish mill");
  assert.equal(operations[0].partName, "Support");
  assert.equal(operations[0].assigneeId, operator.id);
  assert.equal(operations[0].assignedTo, "Wyatt");
  assert.equal(operations[0].department, "Mill");
  assert.equal(operations[0].ownerName, "");
  assert.equal(operations[0].projectRevision, f.revision());
  assert.deepEqual(operations[0].uses, parts[0].uses);
  const elsewhere = await companySources(f.db, otherOwner.id);
  assert.deepEqual(elsewhere.operations, []);
  assert.deepEqual(
    elsewhere.parts.map((p) => p.name),
    ["Other part"],
  );
  ok(await f.call("/occurrences/" + part.occurrenceId + "/archive", "POST"));
  const shared = await f.read();
  assert.deepEqual(
    shared.parts[0].uses.map((p) => p.projectId),
    [target.projectId],
  );
  assert.equal(shared.operations.length, 1);
});

test("standalone items keep their source revision, archived-only items stay out, and duplicate numbers require review", async (t) => {
  const f = await fixture(t);
  const first = await f.add("First");
  const second = await f.add("Second");
  const archived = await f.add("Archived");
  ok(
    await f.call("/occurrences/" + archived.occurrenceId + "/archive", "POST"),
  );
  const part = await createStandalone(f.db, f.owner.id, {
    details: { name: "Standalone" },
    operationId: crypto.randomUUID(),
    expectedRevision: null,
  });
  // Simulate a retained legacy collision. Never merge records by display number.
  f.db.sqlite
    .prepare(
      "UPDATE engine_items SET part_number='mx0100' WHERE project_id=? AND id=?",
    )
    .run(f.projectId, second.itemId);
  f.db.sqlite.exec("PRAGMA query_only=ON");
  const { projects, parts } = await f.read();
  assert.equal(projects.length, 1);
  assert.equal(parts.length, 3);
  const standalone = parts.find((row) => row.itemId === part.itemId);
  assert.equal(standalone.projectId, part.projectId);
  assert.equal(standalone.projectRevision, part.revision);
  assert.equal(standalone.standalone, true);
  assert.deepEqual(standalone.uses, []);
  assert.equal(standalone.needsReview, false);
  assert.deepEqual(
    new Set(parts.filter((row) => row.needsReview).map((row) => row.itemId)),
    new Set([first.itemId, second.itemId]),
  );
});

test("the company directory carries Workshop membership and owner stock without exposing another company's originals", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Custom pad");
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('pads','Pads');
    INSERT INTO workshop_products(id,family_id,name) VALUES ('stock','pads','Stock pad');
    CREATE TABLE inventory_records(owner_id TEXT,kind TEXT,id TEXT,payload TEXT);
    INSERT INTO inventory_records VALUES
      ('other','items','elsewhere','{"productId":"pad","onHand":9,"unit":"pcs"}');`);
  f.db.sqlite
    .prepare("INSERT INTO inventory_records VALUES (?,'items','local',?)")
    .run(
      f.owner.id,
      JSON.stringify({ productId: "pad", onHand: 4, unit: "pcs" }),
    );
  f.db.sqlite
    .prepare(
      `INSERT INTO workshop_products
      (id,family_id,name,library_project_id,library_item_id)
      VALUES ('pad','pads','Library pad',?,?)`,
    )
    .run(f.projectId, part.itemId);
  f.db.sqlite.exec("PRAGMA query_only=ON");
  const { parts } = await f.read();
  assert.equal(parts.length, 2);
  const original = parts.find((row) => row.itemId === part.itemId);
  assert.equal(original.productId, "pad");
  assert.equal(original.workshopListed, true);
  assert.deepEqual(original.stock, [{ unit: "pcs", quantity: 4 }]);
  const outside = await companySources(f.db, "other");
  assert.equal(outside.parts.length, 1);
  assert.equal(outside.parts[0].workshopOnly, true);
  assert.equal(outside.parts[0].projectId, "");
  assert.equal(outside.parts[0].itemId, "stock");
  for (const value of [part.itemId, f.projectId, "Library pad", "Custom pad"])
    assert.equal(JSON.stringify(outside).includes(value), false);
});

test("a development test stays distinct from its parent and a concurrent owner edit invalidates the read", async (t) => {
  const f = await fixture(t);
  const child = await destination(f);
  ok(
    await child.call("", "PATCH", {
      owner_name: "Wes",
      developmentTest: { parentId: f.projectId },
    }),
  );
  const testProject = async () =>
    (await f.read()).projects.find((p) => p.projectId === child.projectId);
  const row = await testProject();
  assert.equal(row.parentProjectId, f.projectId);
  assert.equal(row.ownerName, "Wes");

  // Make a real project edit between the directory read and its verification.
  const interleaved = {
    prepare: f.db.prepare.bind(f.db),
    async batch(statements) {
      const results = await f.db.batch(statements);
      if (
        results.some(({ results }) =>
          results.some((r) => r.parentId === f.projectId),
        )
      )
        ok(await child.call("", "PATCH", { owner_name: "Wyatt" }));
      return results;
    },
  };
  await assert.rejects(companySources(interleaved, f.owner.id), {
    status: 409,
  });
  assert.equal((await testProject()).ownerName, "Wyatt");
});
