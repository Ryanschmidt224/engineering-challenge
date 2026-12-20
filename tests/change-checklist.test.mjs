import { validSavedChecklist } from "../functions/api/change-checklist-backup.js";
import { buildChecklist } from "../functions/api/change-checklist.js";
import { itemContext } from "../functions/api/project-state.js";
import test from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { ok, destination } from "./helpers/project-destination.mjs";

async function seed(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const parent = await f.add("Adapter", { assembly: true });
  const part = await f.add("Bushing", { parent: parent.occurrenceId });
  const endpoint = "/items/" + part.itemId;
  const changes = endpoint + "/changes";
  const read = async () => ok(await f.call(changes));
  const scope = await read();
  assert.equal(scope.checklist, null);
  const actor = {
    participantId: scope.ownerId,
    routingVersion: scope.routingVersion,
  };
  const spec = {
    what: "Widen bore",
    why: "Use a stock pin",
    actions: [],
    recipients: [],
  };
  const { changeId } = ok(
    await f.call(changes, "POST", { ...actor, ...spec, action: "request" }),
  );
  const post = (action, data = {}) =>
    f.call(changes, "POST", { ...actor, action, changeId, ...data });
  ok(await post("accept"));
  const { checklist } = await read();
  const { related, rows, version } = checklist;
  const form = {
    version,
    answers: Object.fromEntries(
      rows.map((row) => [row.id, row.id === "model" ? "yes" : "no"]),
    ),
    impacts: Object.fromEntries(related.map((row) => [row.id, "unaffected"])),
  };
  const release = (checklist) =>
    f.call(endpoint + "/releases", "POST", {
      ...actor,
      checklist,
      occurrenceId: part.occurrenceId,
      whatChanged: spec.what,
      whyChanged: spec.why,
      fileIds: [],
    });
  return {
    ...f,
    scope,
    read,
    post,
    actor,
    spec,
    release,
    form,
    changeId,
    part,
    parent,
    checklist,
    endpoint,
  };
}

test("saved release checklist can wait, but all answers and impacts must be final to issue", async (t) => {
  const f = await seed(t);
  assert.deepEqual(
    f.checklist.related.map((row) => [row.name, row.role]),
    [["Adapter", "Parent assembly"]],
  );
  assert.ok(f.checklist.rows.some((row) => row.label === "SolidWorks model"));
  const pending = { ...f.form, answers: { model: "progress" }, impacts: {} };
  ok(await f.post("checklist", { checklist: pending }));
  const afterSave = await f.read();
  assert.equal(afterSave.checklist.version, f.form.version);
  assert.deepEqual(afterSave.records[0].checklist, pending);
  for (const invalid of [
    { ...f.form, answers: {} },
    { ...f.form, answers: { ...f.form.answers, drawing: "progress" } },
    { ...f.form, answers: { ...f.form.answers, pdf: "skip" } },
    { ...f.form, impacts: {} },
  ])
    assert.equal((await f.release(invalid)).status, 400);
  assert.equal(
    (
      await f.release({
        ...f.form,
        answers: { ...f.form.answers, extra: "yes" },
      })
    ).status,
    409,
  );
  const { releaseId } = ok(await f.release(f.form));
  const saved = ok(await f.call(f.endpoint + "/releases/" + releaseId));
  assert.deepEqual(saved.checklist.rows, f.checklist.rows);
  assert.deepEqual(saved.checklist.answers, f.form.answers);
  assert.deepEqual(saved.checklist.impacts, f.form.impacts);
  assert.equal(saved.checklist.ownerId, f.scope.ownerId);
  assert.equal((await f.read()).checklist, null);
});

test("a linked request on an affected assembly is required and preserved with the release", async (t) => {
  const f = await seed(t);
  const partId = f.checklist.related[0].partId;
  f.form.impacts[partId] = "affected";
  assert.match(
    (await f.release(f.form)).result.error,
    /linked change request/i,
  );
  const { changeId } = ok(
    await f.call("/items/" + f.parent.itemId + "/changes", "POST", {
      ...f.spec,
      ...f.actor,
      action: "request",
      linkedFrom: { partId: f.scope.partId, changeId: f.changeId },
    }),
  );
  const { releaseId } = ok(await f.release(f.form));
  const saved = ok(await f.call(f.endpoint + "/releases/" + releaseId));
  assert.ok(validSavedChecklist(saved.checklist));
  assert.equal(
    validSavedChecklist({ ...saved.checklist, requests: [] }),
    false,
  );
  assert.equal(validSavedChecklist({ ...saved.checklist, answers: {} }), false);
  assert.deepEqual(saved.checklist.requests, [
    { changeId, partId, fromChangeId: f.changeId },
  ]);
});

test("the scope follows the original part to a new assembly, excludes another owner and rejects stale answers", async (t) => {
  const f = await seed(t);
  const other = await destination(f, { id: "another-owner" }, "OTH");
  ok(
    await other.call("/items", "POST", {
      details: { name: "Private assembly", is_assembly: true },
      build: { quantity: 1 },
    }),
  );
  assert.deepEqual((await f.read()).checklist, f.checklist);
  const dest = await destination(f);
  const parent = ok(
    await dest.call("/items", "POST", {
      details: { name: "Destination assembly", is_assembly: true },
      build: { quantity: 1 },
    }),
  );
  ok(
    await dest.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.part.itemId,
      parentId: parent.occurrenceId,
      quantity: 1,
    }),
  );
  const now = await f.read();
  assert.notEqual(now.checklist.version, f.form.version);
  assert.ok(
    now.checklist.related.some((row) => row.name === "Destination assembly"),
  );
  assert.equal((await f.post("checklist", { checklist: f.form })).status, 409);
  assert.equal((await f.release(f.form)).status, 409);
});

test("only unambiguous tool numbers open linked requests, fixture notes remain text", async (t) => {
  const f = await seed(t);
  const fixture = await f.add("Pin gauge");
  const fixtureScope = ok(
    await f.call("/items/" + fixture.itemId + "/changes"),
  );
  const opId = crypto.randomUUID();
  ok(
    await f.call(f.endpoint + "/manufacturing", "PATCH", {
      occurrenceId: f.part.occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: opId,
            title: "Inspect",
            source: "in-house",
            details: [
              {
                id: crypto.randomUUID(),
                kind: "tool",
                value: fixtureScope.part_number,
              },
              {
                id: crypto.randomUUID(),
                kind: "fixture",
                value: "Manual clamping plate",
              },
            ],
          },
        ],
        builds: [],
        quantity: null,
        rate: null,
      },
    }),
  );
  const { checklist } = await f.read();
  assert.ok(checklist.rows.some((row) => row.id === "setup"));
  const gauge = checklist.related.find((row) => row.role === "Tool or gauge");
  const plate = checklist.related.find((row) => row.role === "Fixture");
  assert.equal(gauge.partId, fixtureScope.partId);
  assert.equal(plate.name, "Manual clamping plate");
  assert.equal(plate.partId, null);
  assert.equal((await f.release(f.form)).status, 409);
  ok(
    await f.post("flag", {
      opId,
      note: "Confirm gauge clearance",
      immediate: false,
    }),
  );
  const latest = (await f.read()).checklist;
  assert.notEqual(latest.version, checklist.version);
  const { releaseId } = ok(
    await f.release({
      version: latest.version,
      answers: { ...f.form.answers, setup: "yes" },
      impacts: {
        ...f.form.impacts,
        [gauge.id]: "unaffected",
        [plate.id]: "affected",
      },
    }),
  );
  const issued = ok(await f.call(f.endpoint + "/releases/" + releaseId));
  assert.ok(validSavedChecklist(issued.checklist));
  assert.equal(issued.flags[0].note, "Confirm gauge clearance");
});

test("new concerns and adjustments invalidate saved answers", async (t) => {
  const f = await seed(t);
  ok(await f.post("checklist", { checklist: f.form }));
  const person = f.scope.people.find(
    (row) => row.id !== f.scope.ownerId && !row.archived,
  );
  ok(
    await f.post("concern", {
      participantId: f.scope.ownerId,
      note: "May need a larger locating boss.",
    }),
  );
  const concern = (await f.read()).records[0].concerns[0];
  ok(
    await f.post("resolve", {
      participantId: concern.reviewerId || person.id,
      concernId: concern.id,
      resolution: "adjust",
      note: "Allow clearance for the new pin.",
    }),
  );
  assert.equal((await f.release(f.form)).status, 409);
  const scope = await f.read();
  assert.notEqual(scope.checklist.version, f.form.version);
  assert.equal(scope.records[0].checklist, undefined);
});

test("an owner transfer requires fresh sign-off and changes only the checklist version", async (t) => {
  const f = await seed(t);
  const scope = await f.read();
  const { item } = await itemContext(f.db, f.projectId, f.part.itemId);
  const project = { id: f.projectId, owner_id: f.owner.id };
  const initial = await buildChecklist(f.db, project, item, scope);
  assert.deepEqual(initial, scope.checklist);
  const ownerId = scope.people.find(
    (row) => row.id !== scope.ownerId && !row.archived,
  ).id;
  const transferred = await buildChecklist(f.db, project, item, {
    ...scope,
    ownerId,
  });
  assert.notEqual(initial.version, transferred.version);
  assert.deepEqual({ ...transferred, version: initial.version }, initial);
});
