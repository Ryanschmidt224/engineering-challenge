import test from "node:test";
import assert from "node:assert/strict";
import { createStandalone } from "../functions/api/item-library.js";
import { resetProjects } from "../functions/api/production-reset-projects.js";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";

async function apply(db, plan) {
  const marker = crypto.randomUUID();
  const [, receipt] = await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS reset_receipts(attempt TEXT PRIMARY KEY)",
    ),
    db
      .prepare(`INSERT INTO reset_receipts SELECT ? WHERE ${plan.guard}`)
      .bind(marker, ...plan.values),
    ...plan.statements.map(([sql, ...args]) =>
      db
        .prepare(
          sql + " AND EXISTS(SELECT 1 FROM reset_receipts WHERE attempt=?)",
        )
        .bind(...args, marker),
    ),
  ]);
  return receipt.meta.changes;
}

async function save(f, itemId, occurrenceId, newTemplates = []) {
  const plan = {
    workOrders: true,
    builds: [],
    partNotes: "Shop notes",
    operations: [
      {
        id: crypto.randomUUID(),
        title: "Mill",
        source: "in-house",
        assignee: "Ryan",
        details: [],
        setups: [
          {
            id: crypto.randomUUID(),
            title: "Fixture",
            details: [
              { id: crypto.randomUUID(), kind: "note", value: "Check fit" },
            ],
          },
        ],
      },
    ],
  };
  if (f.itemId !== itemId) delete plan.partNotes;
  ok(
    await f.call("/items/" + itemId + "/manufacturing", "PATCH", {
      plan,
      occurrenceId,
      newTemplates,
    }),
  );
}

test("reset targets only live manufacturing, including archived project copies, and retains signed releases", async (t) => {
  const f = await fixture();
  const { db, owner, itemId } = f;
  t.after(() => db.close());
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  ok(
    await f.call("/items/" + itemId + "/steps", "POST", {
      title: "Assemble",
      body: "Retain this step.",
    }),
  );
  await upload(f, "part.png", new Uint8Array([1]), "support", {
    contentType: "image/png",
  });
  await save(f, itemId, occurrenceId, [
    { id: crypto.randomUUID(), name: "Setup", text: "Fixture" },
  ]);
  const { releaseId } = ok(
    await f.call("/items/" + itemId + "/releases", "POST", {
      occurrenceId,
      whatChanged: "Set bore",
      whyChanged: "Fit",
      fileIds: [],
    }),
  );
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: itemId,
      build: { quantity: 1 },
    }),
  );
  await save(target, pin.itemId, pin.occurrenceId);
  ok(await target.call("/archive", "POST", { archived: true }));
  const clean = await destination(f, owner, "KEEP");
  const foreign = await destination(f, { id: "another-owner" }, "OTH");
  const other = ok(
    await foreign.call("/items", "POST", { details: { name: "Other" } }),
  );
  await save(foreign, other.itemId, (await foreign.state()).occurrences[0].id);
  const foreignBefore = await foreign.state();
  const before = ok(await f.call("/state"));
  const pinnedBefore = await target.state();
  const release = () =>
    db
      .prepare("SELECT * FROM engine_events WHERE project_id=? AND id=?")
      .bind(f.projectId, releaseId)
      .first();
  const released = await release();
  const plan = await resetProjects(db, owner.id);
  assert.deepEqual(plan.counts, {
    projectsUpdated: 2,
    manufacturingPlans: 2,
    manufacturingOperations: 2,
    manufacturingTemplates: 1,
    signedReleasesWithManufacturing: 1,
    projects: 3,
    parts: 1,
    files: 1,
    assemblySteps: 1,
    projectRecords: 0,
    lessons: 0,
    knowledgeTiles: 0,
  });
  assert.deepEqual(ok(await f.call("/state")), before);
  assert.deepEqual(await target.state(), pinnedBefore);
  assert.equal(await apply(db, plan), 1);
  const after = ok(await f.call("/state"));
  const pinnedAfter = await target.state();
  for (const [old, updated] of [
    [before, after],
    [pinnedBefore, pinnedAfter],
  ]) {
    assert.notEqual(updated.project.revision, old.project.revision);
    delete old.items[0].fields.manufacturing;
    assert.deepEqual(updated.items, old.items);
    for (const key of [
      "occurrences",
      "files",
      "media",
      "steps",
      "libraryLinks",
    ])
      assert.deepEqual(updated[key], old[key]);
  }
  assert.equal(
    JSON.parse(after.project.overview).manufacturingTemplates,
    undefined,
  );
  assert.deepEqual(await release(), released);
  assert.deepEqual(await foreign.state(), foreignBefore);
  assert.equal((await clean.state()).project.revision, clean.revision());
  assert.equal(await apply(db, plan), 0);
  const next = await resetProjects(db, owner.id);
  assert.equal(next.counts.projectsUpdated, 0);
  assert.equal(next.counts.signedReleasesWithManufacturing, 1);
  assert.deepEqual(next.statements, []);
});

test("reset guard rejects edits and new projects, and legacy progress is independent of BOM status", async (t) => {
  const f = await fixture();
  const { db, owner, projectId, itemId } = f;
  t.after(() => db.close());
  const stale = await resetProjects(db, owner.id);
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  await save(f, itemId, occurrenceId);
  assert.equal(await apply(db, stale), 0);
  const plan = await resetProjects(db, owner.id);
  await destination(f);
  assert.equal(await apply(db, plan), 0);
  await db
    .prepare(
      "UPDATE engine_items SET fields=json_set(json_remove(fields,'$.manufacturing.workOrders'),'$.manufacturing.operations[0].progress',json(?)) WHERE project_id=? AND id=?",
    )
    .bind(JSON.stringify({ stage: "completed", events: [] }), projectId, itemId)
    .run();
  await db
    .prepare(
      "UPDATE engine_occurrences SET build_status='complete' WHERE project_id=?",
    )
    .bind(projectId)
    .run();
  const ready = await resetProjects(db, owner.id);
  assert.equal(ready.counts.manufacturingOperations, 1);
  assert.equal(await apply(db, ready), 1);
  const result = ok(await f.call("/state"));
  assert.equal(result.items[0].fields.manufacturing, undefined);
  assert.equal(result.occurrences[0].build_status, "complete");
});

test("standalone library setups and template-only projects are included without counting library storage as a project", async (t) => {
  const f = await fixture();
  const { db, owner, env } = f;
  t.after(() => db.close());
  const part = await createStandalone(
    db,
    owner.id,
    {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      details: { name: "Library part" },
    },
    env,
  );
  await db
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json_object('operations',json_array())) WHERE project_id=? AND id=?",
    )
    .bind(part.projectId, part.itemId)
    .run();
  await db
    .prepare("UPDATE engine_projects SET overview=? WHERE id=?")
    .bind(
      JSON.stringify({
        category: "Test",
        manufacturingTemplates: [
          { id: crypto.randomUUID(), name: "Setup", text: "Fixture" },
        ],
      }),
      f.projectId,
    )
    .run();
  db.sqlite.exec(
    "CREATE TABLE lessons(id TEXT); INSERT INTO lessons VALUES('lesson'); CREATE TABLE knowledge_tiles(id TEXT); INSERT INTO knowledge_tiles VALUES('tile');",
  );
  const plan = await resetProjects(db, owner.id);
  assert.equal(plan.counts.parts, 2);
  assert.equal(plan.counts.projects, 1);
  assert.equal(plan.counts.projectsUpdated, 2);
  assert.equal(plan.counts.manufacturingTemplates, 1);
  assert.equal(await apply(db, plan), 1);
  const after = await resetProjects(db, owner.id);
  assert.equal(after.counts.manufacturingPlans, 0);
  assert.equal(after.counts.manufacturingTemplates, 0);
  assert.equal(after.counts.lessons, 1);
  assert.equal(after.counts.knowledgeTiles, 1);
  const current = await db
    .prepare("SELECT overview FROM engine_projects WHERE id=?")
    .bind(f.projectId)
    .first();
  assert.deepEqual(JSON.parse(current.overview), { category: "Test" });
});
