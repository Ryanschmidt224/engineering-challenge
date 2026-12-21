import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectDirectory } from "../functions/api/project-directory.js";
import { ownedProject, uuid } from "../functions/api/project-state.js";
import { developmentTest } from "../assets/project-development-model.js";
import { normalizeOverview } from "../assets/project-overview-model.js";
import { readDirectory } from "../functions/api/team.js";
import { listTasks } from "../functions/api/tasks.js";
import { updateDevelopmentTask } from "../functions/api/project-development.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";

test("development conversion retains project identity, parts, history and BOM separation, including promotion", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const child = await destination(f);
  const saved = ok(
    await child.call("/items", "POST", {
      details: { name: "Joystick", part_number: "JS001" },
      assignNumber: false,
      build: { quantity: 3 },
    }),
  );
  const before = await child.state();
  ok(
    await child.call("", "PATCH", {
      developmentTest: {
        parentId: f.projectId,
        objective: "Wireless control",
        procedure: "Check signal",
        results: "Pass",
        status: "in-progress",
      },
    }),
  );
  const after = await child.state();
  assert.equal(after.project.project_number, before.project.project_number);
  assert.deepEqual(after.items, before.items);
  assert.deepEqual(after.occurrences, before.occurrences);
  assert.equal(after.items[0].id, saved.itemId);
  assert.equal(developmentTest(after.project).results, "Pass");
  const directory = await projectDirectory(f.db, f.owner.id);
  assert.equal(
    directory.find((p) => p.id === child.projectId).test_parent_id,
    f.projectId,
  );
  assert.equal(directory.find((p) => p.id === f.projectId).part_qty, 0);
  assert.equal(directory.find((p) => p.id === child.projectId).part_qty, 3);
  const group = ok(await f.call("/development")).projects;
  assert.equal(
    group.find((p) => p.id === child.projectId).test.objective,
    "Wireless control",
  );
  assert.equal(
    (
      await f.call("", "PATCH", {
        developmentTest: { parentId: child.projectId },
      })
    ).status,
    400,
  );
  const other = await destination(f, { id: "other" });
  assert.equal(
    (
      await child.call("", "PATCH", {
        developmentTest: { parentId: other.projectId },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await child.call("", "PATCH", {
        developmentTest: { parentId: child.projectId },
      })
    ).status,
    400,
  );
  ok(
    await child.call("/overview", "PATCH", {
      action: "summary",
      shortSummary: "Joystick",
      description: "Notes",
      tags: [],
    }),
  );
  assert.equal(
    developmentTest((await child.state()).project).procedure,
    "Check signal",
  );
  ok(await child.call("", "PATCH", { developmentTest: null }));
  const promoted = await child.state();
  assert.equal(developmentTest(promoted.project).parentId, null);
  assert.equal(developmentTest(promoted.project).results, "Pass");
  assert.equal(
    (await projectDirectory(f.db, f.owner.id)).find(
      (p) => p.id === child.projectId,
    ).test_parent_id,
    null,
  );
  assert.equal(ok(await f.call("/development")).projects.length, 1);
});

async function createTest(f, projectId, metadata, projectDetails) {
  const response = await handleProjectWorkspace(
    new Request(engineOrigin + "/api/project-engine/projects/" + projectId, {
      method: "POST",
      headers: { origin: engineOrigin, "content-type": "application/json" },
      body: JSON.stringify({
        name: "New development test",
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        developmentTest: { parentId: f.projectId, ...metadata },
        projectDetails,
      }),
    }),
    f.env,
    f.owner,
  );
  return { status: response.status, result: await response.json() };
}

test("new tests save their own project details atomically, with optional original intent", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const parent = ok(await f.call("/state")).project;
  const id = crypto.randomUUID();
  const summary = {
    shortSummary: "Continuity",
    description: "Check slip ring",
    tags: ["Electronics"],
  };
  const record = {
    goal: "Maintain contact",
    success: "No dropouts",
    plan: "Spin under load",
  };
  const metadata = {
    department: "Electrical",
    results: "Pass",
    conclusion: "Keep design",
  };
  const invalid = await createTest(f, id, metadata, {
    ...summary,
    tags: ["Unknown tag"],
  });
  assert.equal(invalid.status, 400);
  await assert.rejects(ownedProject(f.db, id, f.owner.id), { status: 404 });
  const { revision } = ok(
    await createTest(f, id, metadata, { ...summary, record }),
  );
  const saved = await ownedProject(f.db, id, f.owner.id);
  assert.equal(saved.revision, revision);
  const data = normalizeOverview(saved.overview);
  assert.partialDeepStrictEqual(data, {
    ...summary,
    developmentTest: { ...metadata, parentId: f.projectId },
    intent: record,
  });
  assert.ok(uuid(data.intent.id));
  assert.ok(Number.isFinite(Date.parse(data.intent.createdAt)));
  assert.deepEqual(data.intentVersions, [data.intent]);
  for (const details of [
    { ...summary, tags: [] },
    { ...summary, shortSummary: "", description: "" },
  ]) {
    const child = crypto.randomUUID();
    ok(await createTest(f, child, {}, details));
    const overview = normalizeOverview(
      (await ownedProject(f.db, child, f.owner.id)).overview,
    );
    assert.partialDeepStrictEqual(overview, details);
    assert.equal(overview.intent, null);
    assert.deepEqual(overview.intentVersions, []);
  }
  assert.deepEqual(ok(await f.call("/state")).project, parent);
});

test("editing test and project details preserves separate test data and versions changes to intent", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const child = await destination(f);
  const read = async () =>
    normalizeOverview((await child.state()).project.overview);
  const legacy = {
    parentId: f.projectId,
    objective: "Original objective",
    procedure: "Original procedure",
    results: "Pass",
    conclusion: "Keep",
  };
  ok(await child.call("", "PATCH", { developmentTest: legacy }));
  const original = (await read()).developmentTest;
  assert.partialDeepStrictEqual(original, legacy);
  const summary = {
    shortSummary: "Voltage",
    description: "Test battery",
    tags: ["Electronics"],
  };
  ok(
    await child.call("/overview", "PATCH", {
      action: "details",
      ...summary,
      record: { goal: "12 V" },
    }),
  );
  const initial = await read();
  assert.deepEqual(initial.developmentTest, original);
  const update = (record) =>
    child.call("", "PATCH", {
      developmentTest: { ...original, results: "Repeat" },
      projectDetails: { ...summary, description: "New battery", record },
    });
  assert.equal((await update({ goal: "24 V" })).status, 400);
  assert.deepEqual(await read(), initial);
  const change = { goal: "24 V", reason: "Larger supply" };
  ok(await update(change));
  const edited = await read();
  assert.equal(edited.description, "New battery");
  assert.deepEqual(edited.developmentTest, { ...original, results: "Repeat" });
  assert.partialDeepStrictEqual(edited.intent, change);
  assert.notEqual(edited.intent.id, initial.intent.id);
  assert.deepEqual(edited.intentVersions, [initial.intent, edited.intent]);
  const completed = { ...edited.developmentTest, status: "complete" };
  ok(await child.call("", "PATCH", { developmentTest: completed }));
  assert.deepEqual(await read(), { ...edited, developmentTest: completed });
});

test("new tests are independently numbered, routed through tasks, and guarded against unrelated completion", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const directory = await readDirectory(f.env, f.owner.id);
  const wes = directory.people.find((p) => p.name === "Wes"),
    admin = {
      ownerId: f.owner.id,
      userId: f.owner.id,
      admin: true,
      personId: directory.ownerPersonId,
      directory,
    };
  const member = { ...admin, admin: false, userId: "member", personId: wes.id };
  const projectId = crypto.randomUUID();
  ok(
    await createTest(f, projectId, {
      assigneeId: wes.id,
      department: "Electrical",
    }),
  );
  const task = (await listTasks(f.db, member)).tasks.find(
    (t) => t.source === "development-test",
  );
  assert.equal(task.projectId, projectId);
  assert.equal(task.department, "Electrical");
  assert.equal(task.action, "complete");
  const command = {
    projectId,
    operationId: crypto.randomUUID(),
    expectedRevision: task.revision,
    action: "complete",
  };
  await assert.rejects(
    () =>
      updateDevelopmentTask(
        f.db,
        { ...member, personId: directory.ownerPersonId },
        command,
      ),
    { status: 404 },
  );
  const complete = await updateDevelopmentTask(f.db, member, command);
  assert.deepEqual(
    await updateDevelopmentTask(f.db, member, command),
    complete,
  );
  const done = (await listTasks(f.db, admin)).tasks.find(
    (t) => t.source === "development-test",
  );
  assert.equal(done.bucket, "completed");
  assert.equal(done.undoLabel, "Reopen");
  await updateDevelopmentTask(f.db, admin, {
    ...command,
    action: "undo",
    operationId: crypto.randomUUID(),
    expectedRevision: done.revision,
  });
  assert.equal(
    (await listTasks(f.db, member)).tasks.find(
      (t) => t.source === "development-test",
    ).label,
    "In progress",
  );
});
