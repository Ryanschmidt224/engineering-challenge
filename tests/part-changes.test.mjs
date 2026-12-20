import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { productionRelease } from "../functions/api/part-releases.js";
import { itemContext, ownedProject } from "../functions/api/project-state.js";

const id = () => crypto.randomUUID();
const details = {
  what: "Move the edge break away from the datum",
  why: "Keep full contact on the stop",
};
const request = { action: "request", ...details };
const review = ({ checklist: form }, impact = "unaffected") => ({
  version: form.version,
  answers: Object.fromEntries(form.rows.map((row) => [row.id, "yes"])),
  impacts: Object.fromEntries(form.related.map((row) => [row.id, impact])),
});
async function setup(t, options = {}) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Thrust collar", options);
  const path = "/items/" + part.itemId;
  const scope = async () => ok(await f.call(path + "/changes"));
  const record = async (changeId) =>
    (await scope()).records.find((r) => r.id === changeId);
  const write = (body, opts) => f.call(path + "/changes", "POST", body, opts);
  const create = async (data = request) => ok(await write(data)).changeId;
  const save = async (changeId, action, extra = {}) =>
    ok(await write({ changeId, action, ...extra }));
  const release = (extra = {}, opts) =>
    f.call(
      path + "/releases",
      "POST",
      {
        occurrenceId: part.occurrenceId,
        whatChanged: details.what,
        whyChanged: details.why,
        ...extra,
      },
      opts,
    );
  const route = async (endpoint, data, account = f.owner) => {
    const response = await handleProjectWorkspace(
      new Request(engineOrigin + "/api/project-engine/" + endpoint, {
        method: data ? "POST" : "GET",
        headers: { origin: engineOrigin, "content-type": "application/json" },
        ...(data && { body: JSON.stringify(data) }),
      }),
      f.env,
      account,
    );
    return ok({ status: response.status, result: await response.json() });
  };
  const { people, partId, personId } = await scope();
  const who = (name) => people.find((row) => row.name === name).id;
  return {
    ...f,
    partId,
    ...part,
    revision: f.revision,
    admin: personId,
    machinist: who("Wyatt"),
    engineer: who("Wes"),
    path,
    scope,
    record,
    write,
    create,
    save,
    release,
    route,
  };
}

test("a private inquiry is optional and retains the exact attachment, estimates and original answer on conversion", async (t) => {
  const f = await setup(t);
  const { fileId } = await upload(f, "detail.png", "marked detail", "support", {
    contentType: "image/png",
  });
  const question = {
    personId: f.machinist,
    question: "Does the chamfer clear the stop?",
    dimensions: "0.020 x 45",
    fileIds: [fileId],
  };
  const changeId = await f.create({
    ...details,
    action: "inquiry",
    questions: [question],
  });
  const queue = await f.route("changes");
  assert.equal(queue.scopes[0].partId, f.partId);
  assert.deepEqual(
    (await f.route("changes", null, { id: "unrelated-owner" })).scopes,
    [],
  );
  assert.equal(
    (
      await f.call(
        f.path + "/changes",
        "GET",
        {},
        { owner: { id: "unrelated-owner" } },
      )
    ).status,
    404,
  );
  const q = queue.scopes[0].records[0].questions[0];
  const body = {
    participantId: f.machinist,
    questionId: q.id,
    answer: "changes",
    duration: 0,
    days: 0,
    unit: "minutes",
    work: "Re-seat the stop",
    alternative: "Use a relief.",
  };
  const opts = { operationId: id(), revision: f.revision() };
  const reply = await f.write({ ...body, action: "reply", changeId }, opts);
  assert.deepEqual(
    ok(await f.write({ ...body, action: "reply", changeId }, opts)),
    ok(reply),
  );
  assert.equal((await f.record(changeId)).questions[0].messages.length, 1);
  assert.deepEqual(ok(await f.call("/state")).libraryItems[0].changeCounts, {
    inquiries: 1,
    changes: 0,
  });
  const release = ok(await f.release());
  assert.equal(release.level, 1);
  await f.save(changeId, "convert", details);
  const record = await f.record(changeId);
  assert.deepEqual(record.questions[0].fileIds, [fileId]);
  const message = record.questions[0].messages[0];
  assert.equal(message.alternative, body.alternative);
  assert.equal(message.duration, 0);
  assert.equal(message.days, 0);
  assert.equal(record.history[1].actorId, f.owner.id);
  assert.equal(record.history[1].participantId, f.machinist);
  assert.equal(record.history[1].recordedById, f.admin);
  assert.equal((await f.release()).status, 409);
  assert.deepEqual(ok(await f.call("/state")).libraryItems[0].changeCounts, {
    inquiries: 0,
    changes: 1,
  });
});

test("a decline leaves B current, resubmission and owner sign-off issue C exactly once", async (t) => {
  const f = await setup(t);
  ok(await f.release());
  const current = ok(await f.release());
  const changeId = await f.create({ ...request, participantId: f.machinist });
  const attempt = () =>
    f.call(f.path + "/revisions", "POST", { occurrenceId: f.occurrenceId });
  assert.equal((await attempt()).status, 409);
  assert.equal(
    (await f.write({ changeId, action: "accept", participantId: f.machinist }))
      .status,
    403,
  );
  await f.save(changeId, "decline", { note: "Keep the full shoulder." });
  let scope = await f.scope();
  assert.equal(scope.release.releaseId, current.releaseId);
  assert.equal(scope.level, 3);
  assert.equal(scope.records[0].state, "declined");
  await f.save(changeId, "resubmit", {
    ...details,
    participantId: f.machinist,
  });
  await f.save(changeId, "accept");
  scope = await f.scope();
  const incomplete = review(scope);
  incomplete.answers.model = "progress";
  assert.ok((await f.release({ checklist: incomplete })).status >= 400);
  await f.save(changeId, "checklist", { checklist: incomplete });
  assert.deepEqual((await f.record(changeId)).checklist, incomplete);
  const checkpoint = review(await f.scope());
  const opts = { operationId: id(), revision: f.revision() };
  const issued = ok(await f.release({ checklist: checkpoint }, opts));
  assert.deepEqual(
    ok(await f.release({ checklist: checkpoint }, opts)),
    issued,
  );
  assert.equal(issued.level, 3);
  assert.equal((await f.scope()).level, 4);
  assert.equal((await f.scope()).release.releaseId, issued.releaseId);
  const history = await f.record(changeId);
  assert.equal(history.issuedReleaseId, issued.releaseId);
  assert.deepEqual(
    history.history.map((row) => row.action),
    ["request", "decline", "resubmit", "accept", "checklist", "release"],
  );
  const frozen = ok(await f.call(f.path + "/releases/" + issued.releaseId));
  assert.equal(frozen.checklist.ownerId, f.admin);
  assert.deepEqual(frozen.checklist.answers, checkpoint.answers);
  assert.deepEqual(frozen.changeIds, [changeId]);
});

test("a revised plan reopens actions and invalidates earlier answers, with review decisions and timing retained", async (t) => {
  const f = await setup(t);
  const opId = id();
  ok(
    await f.call(f.path + "/manufacturing", "PATCH", {
      occurrenceId: f.occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          { title: "Mill", source: "in-house", id: opId, details: [] },
        ],
        quantity: null,
        rate: null,
        builds: [],
      },
    }),
  );
  const changeId = await f.create({
    ...request,
    actions: ["release", "manufacture"].map((due) => ({
      personId: f.machinist,
      opId,
      text: "Inspect " + due,
      due,
    })),
  });
  await f.save(changeId, "accept");
  const [first, last] = (await f.record(changeId)).actions;
  const complete = (actionId) =>
    f.save(changeId, "complete", { actionId, participantId: f.machinist });
  assert.equal(
    (await f.release({ checklist: review(await f.scope()) })).status,
    409,
  );
  await complete(first.id);
  const earlier = review(await f.scope());
  await f.save(changeId, "concern", {
    opId,
    participantId: f.machinist,
    note: "The jaw needs clearance.",
  });
  assert.equal(
    (await f.release({ checklist: review(await f.scope()) })).status,
    409,
  );
  const [concern] = (await f.record(changeId)).concerns;
  await f.save(changeId, "resolve", {
    concernId: concern.id,
    resolution: "adjust",
    note: "Relieve the soft jaw.",
  });
  assert.equal((await f.record(changeId)).actions[0].done, false);
  await complete(first.id);
  await f.save(changeId, "flag", {
    opId,
    note: "Check the stop.",
    immediate: true,
  });
  assert.equal((await f.release({ checklist: earlier })).status, 409);
  const { releaseId } = ok(
    await f.release({ checklist: review(await f.scope()) }),
  );
  const get = async () => ok(await f.call(f.path + "/releases/" + releaseId));
  const approve = () =>
    f.call(f.path + "/approvals", "POST", { opId, releaseId });
  assert.equal((await get()).pendingActions.length, 1);
  assert.equal((await get()).flags[0].changeId, changeId);
  assert.equal((await approve()).status, 409);
  const production = async () =>
    productionRelease(
      f.db,
      await ownedProject(f.db, f.projectId, f.owner.id),
      (await itemContext(f.db, f.projectId, f.itemId)).item,
      new Map(),
    );
  await assert.rejects(production, /before manufacture/);
  assert.equal(
    ok(await f.call("/state")).libraryItems[0].release.pendingActions,
    1,
  );
  await complete(last.id);
  assert.deepEqual((await get()).pendingActions, []);
  ok(await approve());
  assert.equal((await production()).releaseId, releaseId);
});

test("owner transfer invalidates stale decisions and the pending review follows the part", async (t) => {
  const f = await setup(t),
    changeId = await f.create(),
    before = await f.scope();
  const view = await f.route("responsibilities");
  const part = view.records.find(
    (row) => row.partId === f.partId && row.kind === "part",
  );
  await f.route("responsibilities", {
    action: "transfer",
    operationId: id(),
    ids: [part.id],
    revision: view.revision,
    ownerId: f.engineer,
  });
  const scope = (await f.route("changes")).scopes[0];
  assert.equal(scope.ownerId, f.engineer);
  assert.ok(scope.records[0].recipients.includes(f.engineer));
  assert.equal(
    (
      await f.write({
        changeId,
        action: "accept",
        routingVersion: before.routingVersion,
      })
    ).status,
    409,
  );
  assert.equal(
    (await f.write({ changeId, action: "accept", participantId: f.admin }))
      .status,
    403,
  );
  await f.save(changeId, "accept", { participantId: f.engineer });
  const checklist = review(await f.scope());
  assert.equal((await f.release({ checklist })).status, 409);
  ok(await f.release({ checklist, participantId: f.engineer }));
  assert.equal(
    (await f.record(changeId)).history.at(-1).participantId,
    f.engineer,
  );
});

test("a related part requires its own request and an untrusted link cannot authorize release", async (t) => {
  const f = await setup(t, { assembly: true }),
    child = await f.add("Pin", { parent: f.occurrenceId });
  const other = await destination(f);
  const pin = ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: child.itemId,
    }),
  );
  assert.equal(
    (await other.call("/items/" + pin.itemId + "/changes", "POST", request))
      .status,
    409,
  );
  const changeId = await f.create();
  await f.save(changeId, "accept");
  const scope = await f.scope();
  assert.equal(scope.checklist.related.length, 1);
  const checklist = review(scope, "affected");
  assert.ok((await f.release({ checklist })).status >= 400);
  const linkedFrom = { partId: f.partId, changeId };
  const submit = (parent) =>
    f.call("/items/" + child.itemId + "/changes", "POST", {
      ...request,
      linkedFrom: parent,
    });
  assert.equal((await submit({ ...linkedFrom, changeId: id() })).status, 409);
  const childChange = ok(await submit(linkedFrom));
  assert.equal(
    (await f.scope()).linkedRequests[0].changeId,
    childChange.changeId,
  );
  const issued = ok(await f.release({ checklist }));
  const saved = ok(await f.call(f.path + "/releases/" + issued.releaseId));
  assert.equal(saved.checklist.requests[0].changeId, childChange.changeId);
  assert.equal(
    ok(await f.call("/items/" + child.itemId + "/changes")).records[0].state,
    "requested",
  );
});
