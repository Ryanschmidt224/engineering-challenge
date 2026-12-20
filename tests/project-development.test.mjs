import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectDirectory } from "../functions/api/project-directory.js";
import { developmentTest } from "../assets/project-development-model.js";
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
  const response = await handleProjectWorkspace(
    new Request(engineOrigin + "/api/project-engine/projects/" + projectId, {
      method: "POST",
      headers: { origin: engineOrigin, "content-type": "application/json" },
      body: JSON.stringify({
        name: "New development test",
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        developmentTest: {
          parentId: f.projectId,
          assigneeId: wes.id,
          department: "Electrical",
        },
      }),
    }),
    f.env,
    f.owner,
  );
  assert.equal(response.status, 200, await response.clone().text());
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
