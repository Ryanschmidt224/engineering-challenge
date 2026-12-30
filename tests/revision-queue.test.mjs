import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Log, LogLevel } from "miniflare";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { readDirectory } from "../functions/api/team-directory.js";

const id = () => crypto.randomUUID();
const op = (title) => ({
  id: id(),
  title,
  source: "in-house",
  assignee: "Wyatt",
  details: [],
});

function request(env, owner) {
  return async (path, body, method = body ? "POST" : "GET", expected = 200) => {
    const response = await handleProjectWorkspace(
      new Request(engineOrigin + "/api/project-engine/" + path, {
        method,
        headers: { origin: engineOrigin, "content-type": "application/json" },
        ...(body && { body: JSON.stringify({ operationId: id(), ...body }) }),
      }),
      env,
      owner,
    );
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  };
}

// The queue, directory and order admission use different SQL projections.
// Exercise the release commands and aggregate queries against workerd D1.
test("D1 keeps the owner queue, approval evidence and manufacturing preview in agreement", async (t) => {
  const runtime = new Miniflare({
    modules: true,
    script: "export default {fetch(){ return new Response('fixture'); }}",
    compatibilityDate: "2026-07-30",
    d1Databases: ["DB"],
    r2Buckets: ["PHOTOS"],
    log: new Log(LogLevel.ERROR),
  });
  t.after(() => runtime.dispose());
  const env = {
    WORKSHOP_DB: await runtime.getD1Database("DB"),
    PHOTOS: await runtime.getR2Bucket("PHOTOS"),
  };
  const owner = { id: "shop-owner", displayName: "Administrator" };
  const call = request(env, owner);
  const empty = await call("reviews");
  assert.deepEqual(empty.reviews, []);
  await call("reviews", {}, "POST", 405);
  const { projectId, itemId, occurrenceId, revision } = await call("library", {
    expectedRevision: null,
    details: { name: "Locator block", fields: { supply: "made" } },
  });
  const base = "projects/" + projectId,
    path = base + "/items/" + itemId;
  const mill = op("Mill"),
    inspect = op("Inspect");
  const saved = await call(
    path + "/manufacturing",
    {
      occurrenceId,
      expectedRevision: revision,
      plan: { workOrders: true, operations: [mill, inspect], builds: [] },
    },
    "PATCH",
  );
  const release = await call(path + "/releases", {
    occurrenceId,
    expectedRevision: saved.revision,
    whatChanged: "Move a locating bore",
    whyChanged: "Clear the stop",
  });
  const { releaseId } = release;
  const get = async () => (await call(base + "/state")).libraryItems[0].release;
  const queue = async () => (await call("reviews")).reviews;
  assert.deepEqual(
    (await get()).reviewHolds.map((r) => r.status),
    ["pending", "pending"],
  );
  const first = (await queue())[0];
  assert.equal(first.ownerId, empty.personId);
  const reviewFor = async (personId, ...departments) =>
    (
      await request(env, { ...owner, teamMember: true, personId, departments })(
        path + "/releases/" + releaseId,
      )
    ).operations[0];
  assert.equal((await reviewFor(first.ownerId, "Machining")).readOnly, false);
  assert.equal((await reviewFor(first.ownerId, "Assembly")).readOnly, true);
  assert.equal((await reviewFor(id(), "Machining")).readOnly, true);
  assert.equal((await reviewFor(first.ownerId)).readOnly, true);
  const change = {
    releaseId,
    opId: mill.id,
    status: "deferred",
    participantId: first.ownerId,
    routingVersion: first.routingVersion,
    expectedRevision: first.revision,
    operationId: id(),
  };
  const defer = await call(path + "/approvals", change);
  assert.deepEqual(await call(path + "/approvals", change), defer);
  assert.equal((await get()).reviewHolds[0].status, "deferred");
  const issue = {
    ...change,
    operationId: id(),
    status: "attention",
    expectedRevision: defer.revision,
  };
  await call(path + "/approvals", issue, "POST", 400);
  issue.note = "Verify the stop";
  const attention = await call(path + "/approvals", issue);
  assert.equal((await queue())[0].status, "attention");
  assert.equal((await get()).reviewHolds[0].status, "attention");
  const updated = await call(path + "/approvals", {
    ...change,
    operationId: id(),
    status: "approved",
    expectedInstructionLevel: 1,
    instructionText: "Use a 3 mm pin.",
    expectedRevision: attention.revision,
  });
  const amended = await call(path + "/approvals", {
    ...change,
    operationId: id(),
    status: "approved",
    expectedInstructionLevel: 2,
    instructionText: "Use a 4 mm pin.",
    expectedRevision: updated.revision,
  });
  assert.equal(amended.instructionLevel, 3);
  const preview = await get();
  assert.equal(preview.reviewHolds.length, 1);
  assert.equal(preview.reviewHolds[0].opId, inspect.id);
  const operation = preview.manufacturing.operations[0];
  assert.equal(operation.instructionLevel, 3);
  assert.equal(operation.details.at(-1).value, "Use a 4 mm pin.");
  const [current] = await queue();
  assert.equal(current.reviewedBy, "Ryan");
  assert.equal(current.approvedBy, owner.displayName);
  assert.equal(current.instructionLevel, 3);
  const other = await request(env, { id: "another-shop" })("reviews");
  assert.deepEqual(other.reviews, []);
  assert.deepEqual(other.dispositions, []);
  assert.deepEqual(other.histories, {});
});

test("a review follows transferred ownership without trusting the operator, old owner or a stale page", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { itemId, occurrenceId } = await f.add("Adapter");
  const path = "/items/" + itemId,
    mill = op("Mill");
  ok(
    await f.call(path + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: { workOrders: true, operations: [mill], builds: [] },
    }),
  );
  const issue = (whatChanged) =>
    f
      .call(path + "/releases", "POST", {
        occurrenceId,
        whatChanged,
        whyChanged: "Fit",
      })
      .then(ok);
  const { releaseId } = await issue("First article");
  const route = request(f.env, f.owner);
  const team = await readDirectory(f.env, f.owner.id);
  const wes = team.people.find((p) => p.name === "Wes").id;
  const before = await route("reviews");
  const view = await route("responsibilities");
  await route("responsibilities", {
    action: "transfer",
    ownerId: wes,
    revision: view.revision,
    ids: [view.records.find((r) => r.operationId === mill.id).id],
  });
  const decide = (fields, options) =>
    f.call(
      path + "/approvals",
      "POST",
      { opId: mill.id, status: "unchanged", releaseId, ...fields },
      options,
    );
  assert.equal(
    (
      await decide({
        participantId: wes,
        routingVersion: before.reviews[0].routingVersion,
      })
    ).status,
    409,
  );
  for (const data of [
    {},
    { participantId: before.personId },
    { participantId: team.people.find((p) => p.name === "Wyatt").id },
  ])
    assert.equal((await decide(data)).status, 403);
  const current = (await route("reviews")).reviews[0];
  assert.equal(current.ownerId, wes);
  const signed = { participantId: wes, routingVersion: current.routingVersion };
  assert.equal((await decide({ ...signed, status: "another" })).status, 400);
  assert.equal(
    (await decide({ ...signed, instructionText: "Silent replacement" })).status,
    400,
  );
  ok(await decide({ ...signed, approvedBy: "Spoofed", reviewedBy: "Spoofed" }));
  const link = await destination(f);
  ok(await link.use({ sourceProjectId: f.projectId, sourceItemId: itemId }));
  await issue("Second design");
  await issue("Third design");
  const { reviews, histories } = await route("reviews");
  const third = reviews.find((r) => r.level === 3),
    first = reviews.find((r) => r.level === 1);
  assert.equal(first.reviewedBy, "Wes");
  assert.equal(first.approvedBy, f.owner.id);
  assert.ok(first.pinned && !first.latest);
  assert.equal(third.lastApproval.level, 1);
  assert.equal(third.status, "pending");
  assert.deepEqual(
    histories[third.partId].map((r) => r.whatChanged),
    ["First article", "Second design", "Third design"],
  );
  assert.equal((await decide({ ...signed, status: "deferred" })).status, 409);
});
