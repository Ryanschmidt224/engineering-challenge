import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { counts } from "./helpers/project-workspace.mjs";

const state = async (f) => ok(await f.call("/state"));
const preview = async (f) => ok(await f.call("/renumber"));
const submit = (f, review, options = {}) =>
  f.call("/renumber", "POST", review, {
    revision: review.revision,
    ...options,
  });
const manual = async (f, name, number) =>
  ok(
    await f.call("/items", "POST", {
      assignNumber: false,
      details: { name, part_number: number },
    }),
  );

test("project numbering applies the reviewed list once and keeps both complete assembly configurations", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const top = await f.add("Drive", { assembly: true }),
    frame = await f.add("Case", { assembly: true, parent: top.occurrenceId }),
    part = await f.add("Cover", { parent: frame.occurrenceId, quantity: 3 });
  ok(
    await f.call("/items/" + part.itemId + "/placements", "POST", {
      parentId: frame.occurrenceId,
      build: { quantity: 2 },
    }),
  );
  const before = await state(f);
  const review = await preview(f);
  assert.equal(review.prefix, "P1001-");
  assert.equal(review.previousPrefix, "MX");
  assert.equal(review.revision, before.project.revision);
  assert.deepEqual(
    review.changes.map((c) => [c.from, c.to]),
    [
      ["MX001", "P1001-000"],
      ["MX002", "P1001-002"],
      ["MX100", "P1001-100"],
    ],
  );
  const options = { operationId: crypto.randomUUID() };
  const saved = ok(await submit(f, review, options));
  assert.equal(saved.changed, 3);
  assert.deepEqual(ok(await submit(f, review, options)), saved);
  const after = await state(f);
  assert.equal(after.project.prefix, "P1001-");
  assert.deepEqual(after.occurrences, before.occurrences);
  assert.deepEqual(
    after.items,
    before.items.map((i) => ({
      ...i,
      part_number: review.changes.find((c) => c.itemId === i.id).to,
    })),
  );
  assert.deepEqual((await preview(f)).changes, []);
  const events = f.db.sqlite
    .prepare(
      "SELECT item_id,payload FROM engine_events WHERE type='part_renumbered'",
    )
    .all();
  assert.equal(events.length, 3);
  const event = JSON.parse(
    events.find((e) => e.item_id === top.itemId).payload,
  );
  assert.equal(event.changes[0].key, "part_number");
  for (const [id, number] of [
    [event.before, "MX100"],
    [event.after, "P1001-100"],
  ]) {
    const snapshot = ok(await f.call("/configurations/" + id)).snapshot;
    const children = snapshot.composition[0].design.composition;
    assert.deepEqual(
      children.map((c) => c.design.item.part_number),
      [number, number],
    );
  }
  const next = await f.add("Latch");
  assert.equal(
    (await state(f)).items.find((i) => i.id === next.itemId).part_number,
    "P1001-101",
  );
  assert.equal(
    (
      await f.call("/items", "POST", {
        assignNumber: false,
        details: { name: "Another", part_number: "mx0100" },
      })
    ).status,
    409,
  );
});

test("renumbering protects archived, general and cross-project items and reserves suffixes before filling gaps", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const other = await destination(f);
  await manual(f, "Manual number", "old-55");
  await f.add("Application", { kind: "code" });
  const archive = await f.add("Retired");
  ok(await f.call("/occurrences/" + archive.occurrenceId + "/archive", "POST"));
  const shared = await f.add("Shared");
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: shared.itemId,
    }),
  );
  await manual(f, "General", "IT1000");
  const review = await preview(f);
  assert.deepEqual(
    review.changes.map((c) => [c.from, c.to]),
    [
      ["old-55", "P1001-101"],
      ["MX100", "P1001-100"],
    ],
  );
  assert.deepEqual(review.skipped.map((c) => c.reason).sort(), [
    "Archived",
    "General numbering",
    "Shared across projects",
  ]);
  assert.equal(
    (await preview(other)).skipped[0].reason,
    "Shared across projects",
  );
  const otherBefore = await state(other);
  assert.equal(ok(await submit(f, review)).changed, 2);
  assert.deepEqual((await state(other)).items, otherBefore.items);
  assert.deepEqual((await state(f)).items.map((i) => i.part_number).sort(), [
    "IT1000",
    "MX101",
    "MX102",
    "P1001-100",
    "P1001-101",
  ]);
});

test("renumbering rejects edited proposals, stale revisions and numbers claimed in another project", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  await f.add("Grip");
  const first = await preview(f);
  for (const patch of [
    { prefix: "Wrong" },
    { previousPrefix: "Wrong" },
    { changes: [] },
    { changes: [{ ...first.changes[0], to: "Other" }] },
  ])
    assert.equal((await submit(f, { ...first, ...patch })).status, 409);
  await f.add("Body");
  assert.equal((await submit(f, first)).status, 409);
  const other = await destination(f);
  const reviewed = await preview(f);
  await manual(other, "Hold", "p1001-0100");
  assert.equal((await submit(f, reviewed)).status, 409);
  const current = await preview(f);
  assert.deepEqual(
    current.changes.map((c) => c.to),
    ["P1001-102", "P1001-101"],
  );
  const batch = f.db.batch.bind(f.db);
  let raced = false;
  f.db.batch = async (stmts) => {
    const result = await batch(stmts);
    if (result[1]?.results[0]?.versions && !raced) {
      raced = true;
      await manual(other, "Race", "P1001-102");
    }
    return result;
  };
  assert.equal((await submit(f, current)).status, 409);
  assert.ok(raced);
  const retained = await state(f);
  assert.equal(retained.project.prefix, "MX");
  assert.deepEqual(retained.items.map((i) => i.part_number).sort(), [
    "MX100",
    "MX101",
  ]);
});

test("a large renumber stays within D1 binding limits and an interrupted write rolls back all changes", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  for (let i = 0; i < 45; i++) await f.add("Part " + i);
  const review = await preview(f);
  const start = await counts(f.db);
  const batch = f.db.batch.bind(f.db);
  f.db.batch = async (stmts) => {
    if (stmts.length > 45)
      stmts.push(f.db.prepare("SELECT * FROM missing_table"));
    return batch(stmts);
  };
  const report = t.mock.method(console, "error", () => {});
  assert.equal((await submit(f, review)).status, 500);
  report.mock.restore();
  assert.deepEqual(await counts(f.db), start);
  assert.deepEqual(await preview(f), review);
  f.db.batch = batch;
  assert.equal(ok(await submit(f, review)).changed, 45);
});
