import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { readDirectory } from "../functions/api/team.js";
import { listTasks, updateTask } from "../functions/api/tasks.js";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import {
  hasManufacturingDraft,
  manufacturingSession,
} from "../assets/manufacturing/session.js";
import { createProjectClient } from "../assets/project-client.js";

const id = () => crypto.randomUUID();
const op = (title, assignee, extra = {}) => ({
  id: id(),
  source: "in-house",
  title,
  assignee,
  details: [],
  ...extra,
});
const command = (task, action = task.action) => ({
  expectedRevision: task.revision,
  operationId: id(),
  projectId: task.projectId,
  itemId: task.itemId,
  occurrenceId: task.occurrenceId,
  opId: task.opId,
  action,
});
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const directory = await readDirectory(f.env, f.owner.id);
  const admin = {
    admin: true,
    userId: f.owner.id,
    ownerId: f.owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const wes = directory.people.find((p) => p.name === "Wes");
  const member = {
    ...admin,
    admin: false,
    userId: "wes-user",
    personId: wes.id,
  };
  const get = async (who = admin) => (await listTasks(f.db, who)).tasks;
  const act = (body, who = admin) => updateTask(f.db, who, body);
  const save = (operations, revision = f.revision()) =>
    f.call(
      "/items/" + f.itemId + "/manufacturing",
      "PATCH",
      { plan: { ...emptyManufacturing(), operations } },
      { revision },
    );
  const seed = (operations) =>
    seedLegacyBuild(f, { ...emptyManufacturing(), operations });
  return { ...f, seed, save, get, act, admin, member, wes };
}
test("only the current assignee advances work, and a vendor handoff waits for receipt and completion", async (t) => {
  const { seed, get, act, admin, member, db, wes } = await setup(t);
  wes.departments = ["Machining"];
  const step = op("Heat treat", "Wes", {
    source: "outside",
    assigneeId: wes.id,
    vendor: "Phoenix Coatings",
    partCost: 564,
    details: [{ id: id(), kind: "note", value: "owner-only note" }],
  });
  seed([op("", ""), op("Mill", "ryan"), step, op("Inspect", "Wyatt")]);
  let tasks = await get();
  assert.deepEqual(
    tasks.map((t) => [t.position, t.bucket, t.action]),
    [
      [1, "ready", "complete"],
      [2, "upcoming", null],
      [3, "upcoming", null],
    ],
  );
  assert.equal(tasks[0].assigneeId, admin.personId);
  const scoped = await listTasks(db, member);
  assert.equal(scoped.people.length, 1);
  assert.equal(scoped.tasks.length, 1);
  assert.doesNotMatch(
    JSON.stringify(scoped),
    /Ryan|Wyatt|owner-only note|partCost|Mill|Inspect/,
  );
  assert.deepEqual(await get({ ...admin, ownerId: "other" }), []);
  await assert.rejects(act(command(tasks[0]), member), { status: 404 });
  await assert.rejects(act(command(tasks[1], "order"), member), {
    status: 409,
  });
  const first = command(tasks[0]),
    result = await act(first);
  assert.equal(result.next, "Wes · Heat treat");
  assert.equal(result.assigneeId, admin.personId);
  assert.equal(result.progress.stage, "completed");
  assert.deepEqual(await act(first), result);
  await assert.rejects(act({ ...first, operationId: id() }), { status: 409 });
  tasks = await get();
  assert.deepEqual(result.progress.events, tasks[0].events);
  const vendor = tasks[1];
  assert.equal(vendor.action, "order");
  assert.ok(vendor.notificationId);
  await assert.rejects(act(command(vendor, "complete"), member), {
    status: 409,
  });
  const ordered = await act(command(vendor), member);
  assert.deepEqual(Object.keys(ordered).sort(), ["next", "revision"]);
  tasks = await get();
  assert.equal(tasks[1].action, "receive");
  assert.equal(tasks[1].notificationId, vendor.notificationId);
  assert.equal(tasks[2].bucket, "upcoming");
  assert.equal(tasks[0].undoLabel, "");
  await assert.rejects(act(command(tasks[0], "undo")), { status: 409 });
  await assert.rejects(act(command(tasks[1], "undo"), member), { status: 403 });
  await act(command(tasks[1]), member);
  tasks = await get();
  assert.equal(tasks[1].label, "Received");
  assert.equal(tasks[2].bucket, "upcoming");
  await act(command(tasks[1]), member);
  tasks = await get();
  assert.equal(tasks[2].bucket, "ready");
  assert.deepEqual(
    tasks[1].events.map((e) => [e.stage, e.by]),
    [
      ["ordered", "Wes"],
      ["received", "Wes"],
      ["completed", "Wes"],
    ],
  );
  assert.equal(tasks[1].undoLabel, "Reopen");
  const reopened = await act(command(tasks[1], "undo"));
  assert.equal(reopened.progress.stage, "received");
  tasks = await get();
  assert.equal(tasks[1].action, "complete");
  assert.equal(tasks[2].bucket, "upcoming");
  assert.equal((await get(member))[0].undoLabel, "");
  await act(command(tasks[1], "undo"));
  const unstarted = await act(command((await get())[1], "undo"));
  assert.equal(unstarted.progress, null);
  assert.equal(unstarted.assigneeId, wes.id);
});
test("named work never skips an empty assignment or missing vendor, and edits cannot fabricate or erase progress", async (t) => {
  const { seed, save, get, act, call, itemId, admin } = await setup(t);
  const first = op("Order material", "", { source: "outside", vendor: "" });
  const next = op("Saw", "Wes");
  seed([first, next]);
  let tasks = await get();
  assert.match(tasks[0].blocked, /person/i);
  assert.equal(tasks[1].bucket, "upcoming");
  await assert.rejects(act(command(tasks[0], "order")), { status: 409 });
  first.assignee = "Ryan";
  assert.equal((await save([first, next])).status, 200);
  assert.match((await get())[0].blocked, /vendor/i);
  first.vendor = "Supply Co";
  assert.equal(
    (await save([{ ...first, assigneeId: id() }, next])).status,
    400,
  );
  const forged = {
    stage: "ordered",
    events: [{ stage: "ordered", at: new Date().toISOString(), by: "Ryan" }],
  };
  assert.equal(
    (await save([{ ...first, progress: forged }, next])).status,
    400,
  );
  assert.equal((await save([first, next])).status, 200);
  const result = await act(command((await get())[0]));
  const current = (await call("/state")).result.items.find(
    (item) => item.id === itemId,
  ).fields.manufacturing.operations;
  const locked = current[0];
  assert.equal(locked.assigneeId, admin.personId);
  for (const invalid of [
    [next],
    [next, locked],
    [first, next],
    [{ ...locked, title: "New order" }, next],
    [{ ...locked, assignee: "Wyatt" }, next],
    [{ ...locked, vendor: "Other" }, next],
  ]) {
    assert.equal((await save(invalid, result.revision)).status, 400);
  }
  assert.equal(
    (await save([{ ...locked, batchCost: 100 }, next], result.revision)).status,
    200,
  );
  assert.equal((await get())[0].label, "Ordered");
});
test("inline progress retries a lost response once and keeps the part in sync without overwriting other edits", async (t) => {
  const { seed, get, act, call, projectId, itemId, admin } = await setup(t);
  seed([op("Mill", "Ryan"), op("Inspect", "Wes")]);
  const [{ occurrenceId }] = await get();
  const client = createProjectClient({
    fetcher: async () => Response.json((await call("/state")).result),
  });
  const state = await client.load(projectId);
  const item = state.items.find((row) => row.id === itemId);
  const draft = manufacturingSession({ client, projectId, occurrenceId }, item);
  const [first, second] = draft.plan.operations;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(path, "/api/tasks");
    const request = JSON.parse(options.body);
    requests.push(request);
    const result = await act(request);
    if (requests.length === 1) throw Error("Lost response");
    return Response.json(result);
  });
  const firstAttempt = draft.advance(first, "complete");
  assert.equal(hasManufacturingDraft(client), true);
  await assert.rejects(draft.advance(first, "complete"), /Finish saving/);
  await assert.rejects(firstAttempt, /Lost response/);
  assert.equal(first.progress, undefined);
  const retry = draft.advance(first, "complete");
  item.fields.description = "Unrelated edit";
  await retry;
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(hasManufacturingDraft(client), false);
  assert.equal(item.fields.description, "Unrelated edit");
  assert.equal(first.assigneeId, admin.personId);
  assert.equal(first.progress.stage, "completed");
  assert.deepEqual(
    item.fields.manufacturing.operations[0].progress,
    first.progress,
  );
  assert.equal(client.cachedProject(projectId), null);
  const tasks = await get();
  assert.equal(client.state.project.revision, tasks[1].revision);
  // A newer action in My tasks cannot be overwritten by an open part.
  await act(command(tasks[1]));
  await assert.rejects(draft.advance(second, "complete"), { status: 409 });
  assert.equal(second.progress, undefined);
  assert.equal(draft.busy, false);
});
test("active placements share one queue and archived branches stop contributing to totals", async (t) => {
  const { seed, get, call, itemId, member, admin, wes } = await setup(t);
  seed([op("Mill", "Wes"), op("Inspect", "Wes", { assigneeId: wes.id })]);
  wes.aliases = ["Wes"];
  wes.name = "Wesley";
  assert.deepEqual(
    (await get(member)).map((task) => task.assignee),
    ["Wesley", "Wesley"],
  );
  const parent = (
    await call("/items", "POST", {
      details: { name: "Sub", is_assembly: true },
      build: { quantity: 3 },
    })
  ).result;
  assert.ok(parent.occurrenceId, JSON.stringify(parent));
  const extra = await call("/items/" + itemId + "/placements", "POST", {
    parentId: parent.occurrenceId,
    build: { quantity: 2 },
  });
  assert.equal(extra.status, 200);
  const tasks = await get();
  assert.equal(tasks.length, 2);
  assert.match(tasks[0].quantity, /^7\b/);
  assert.equal(
    (await call("/occurrences/" + parent.occurrenceId + "/archive", "POST"))
      .status,
    200,
  );
  assert.match((await get())[0].quantity, /^1\b/);
  const only = (await get())[0].occurrenceId;
  assert.equal(
    (await call("/occurrences/" + only + "/archive", "POST")).status,
    200,
  );
  assert.deepEqual(await get(admin), []);
});

test("project backup preserves handoffs, with independent notification and completion on a restored copy", async (t) => {
  const { seed, get, act, projectId, env, owner } = await setup(t);
  seed([op("Mill", "Ryan"), op("Inspect", "Wes")]);
  await act(command((await get())[0]));
  const request = (suffix, options) =>
    handleProjectWorkspace(
      new Request(
        "https://preview.example.test/api/project-engine/projects/" + suffix,
        options,
      ),
      env,
      owner,
    );
  const backup = await request(projectId + "/export");
  assert.equal(backup.status, 200);
  const copy = id();
  const restore = await request(copy + "/import-copy?name=Recovered", {
    method: "POST",
    headers: {
      "content-type": "application/x-ndjson",
      "x-operation-id": id(),
      "x-project-revision": "new",
    },
    body: await backup.text(),
  });
  assert.equal(restore.status, 200, await restore.text());
  const tasks = await get();
  assert.equal(tasks.length, 4);
  const copied = tasks.filter((task) => task.projectId === copy);
  assert.deepEqual(
    copied[0].events,
    tasks.find((task) => task.projectId === projectId).events,
  );
  assert.equal(copied[1].action, "complete");
  assert.notEqual(
    copied[1].notificationId,
    tasks.find((task) => task.projectId === projectId && task.action)
      .notificationId,
  );
  await act(command(copied[1]));
  assert.deepEqual(
    (await get())
      .filter((task) => task.bucket === "ready")
      .map((task) => task.projectId),
    [projectId],
  );
});

test("The traveler confirms an ordered outside step and releases the next task exactly once", async (t) => {
  const { seed, get, act, member } = await setup(t);
  const outside = op("Order material", "Wes", {
    source: "outside",
    vendor: "Supply Co",
  });
  seed([outside, op("Mill", "Ryan")]);
  const [first] = await get();
  await assert.rejects(act(command(first, "receiveAndComplete")), {
    status: 409,
  });
  await act(command(first));
  const complete = command((await get())[0], "receiveAndComplete");
  await assert.rejects(act(complete, member), { status: 403 });
  const result = await act(complete);
  assert.deepEqual(await act(complete), result);
  assert.deepEqual(
    result.progress.events.map((event) => event.stage),
    ["ordered", "received", "completed"],
  );
  assert.equal(result.next, "Ryan · Mill");
  const [done, next] = await get();
  assert.equal(next.action, "complete");
  await assert.rejects(act(command(next, "receiveAndComplete")), {
    status: 409,
  });
  assert.equal((await act(command(done, "undo"))).progress.stage, "received");
});

test("Only explicitly authorized members may claim their ready department queue", async (t) => {
  const { seed, get, act, member, wes } = await setup(t);
  const mill = op("Part A", "", { department: "mill" });
  const inspect = op("Inspect", "", { department: "Shipping" });
  seed([mill, inspect]);
  const [first, second] = await get();
  assert.equal(first.department, "Mill");
  assert.equal(first.action, null);
  assert.equal(first.label, "In queue");
  assert.deepEqual(await get(member), []);
  await assert.rejects(act(command(first, "claim"), member), { status: 404 });
  wes.departments = ["Mill", "Shipping"];
  const [ready] = await get(member);
  assert.equal(ready.canClaim, true);
  assert.equal((await get(member)).length, 1);
  await assert.rejects(act(command(second, "claim"), member), { status: 404 });
  await assert.rejects(
    act(
      { ...command(first, "assign"), department: "", assigneeId: wes.id },
      member,
    ),
    { status: 403 },
  );
  const request = command(first, "claim");
  const claimed = await act(request, member);
  assert.deepEqual(await act(request, member), claimed);
  const [assigned] = await get(member);
  assert.equal(assigned.assigneeId, wes.id);
  assert.equal(assigned.department, "Mill");
  assert.equal(assigned.action, "complete");
  await act(command(assigned), member);
  const [done, next] = await get();
  assert.equal(next.label, "In queue");
  await assert.rejects(
    act({ ...command(done, "assign"), department: "", assigneeId: wes.id }),
    { status: 409 },
  );
  await act({ ...command(next, "assign"), department: "", assigneeId: wes.id });
  assert.equal((await get())[1].department, undefined);
});
