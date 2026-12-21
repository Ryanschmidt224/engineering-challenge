import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { projectDuties } from "../functions/api/project-duties.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { responsibilities } from "../functions/api/company-responsibilities.js";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const directory = await readDirectory(f.env, f.owner.id);
  const [ryan, wes, wyatt] = ["Ryan", "Wes", "Wyatt"].map((name) =>
    directory.people.find((p) => p.name === name),
  );
  const plan = (from, to) =>
    projectDuties(f.db, f.owner.id, from, to, directory);
  const guard = async ({ guards }) => {
    const { ok } = await f.db
      .prepare(
        "SELECT " +
          guards.map((g) => "(" + g.sql + ")").join(" AND ") +
          " AS ok",
      )
      .bind(...guards.flatMap((g) => g.values))
      .first();
    return !!ok;
  };
  const list = (body) =>
    responsibilities(
      new Request(
        engineOrigin + "/api/project-engine/responsibilities",
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
      f.env,
      f.owner.id,
    );
  const transfer = async (to, selected) => {
    const { records, revision } = await list();
    return list({
      action: "transfer",
      operationId: crypto.randomUUID(),
      ownerId: to.id,
      revision,
      ids: records.filter(selected).map((r) => r.id),
    });
  };
  return { ...f, directory, ryan, wes, wyatt, plan, guard, list, transfer };
}

test("project duty preview is read-only, legacy labels and active operator IDs follow handoff and completed work survives", async (t) => {
  const f = await fixture(t);
  const { itemId } = await f.add("Stem");
  const outside = await destination(f, { id: "other-owner" });
  const beforeOutside = await outside.state();
  const { wes, ryan, wyatt } = f;
  const op = (title, other = {}) => ({
    id: crypto.randomUUID(),
    source: "in-house",
    title,
    assignee: "Ryan",
    assigneeId: ryan.id,
    details: [],
    ...other,
  });
  const ops = [
    op("Saw", {
      progress: {
        stage: "completed",
        events: [{ stage: "completed", by: "Ryan", at: "old" }],
      },
    }),
    op("Mill", { assignee: "Legacy Name" }),
    op("Inspect", { assigneeId: undefined, assignee: " ryan  " }),
    op("Finish", { assigneeId: wyatt.id }),
  ];
  const priorRun = [{ operator: "Ryan" }];
  f.db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json(?)) WHERE project_id=? AND id=?",
    )
    .run(
      JSON.stringify({ operations: ops, previousRun: priorRun }),
      f.projectId,
      itemId,
    );
  const get = () =>
    JSON.parse(
      f.db.sqlite
        .prepare("SELECT fields FROM engine_items WHERE project_id=? AND id=?")
        .get(f.projectId, itemId).fields,
    ).manufacturing;
  const preview = await f.plan(ryan, null);
  assert.equal(preview.count, 3);
  assert.equal(preview.writes.length, 0);
  assert.equal(
    f.db.sqlite.prepare("SELECT count(*) n FROM company_workspaces").get().n,
    0,
  );
  const previous = get(),
    revision = f.revision();
  const step = await f.plan(ryan, wes);
  assert.deepEqual(get(), previous);
  assert.ok(await f.guard(step));
  await f.db.batch(step.writes);
  assert.equal(await f.guard(step), false);
  const current = get();
  for (const i of [1, 2]) {
    assert.equal(current.operations[i].assigneeId, wes.id);
    assert.equal(current.operations[i].assignee, wes.name);
  }
  assert.deepEqual(current.operations[0], previous.operations[0]);
  assert.deepEqual(current.operations[3], previous.operations[3]);
  assert.deepEqual(current.previousRun, previous.previousRun);
  const { project } = ok(await f.call("/state"));
  assert.equal(project.owner_name, wes.name);
  assert.notEqual(project.revision, revision);
  assert.deepEqual(await outside.state(), beforeOutside);
});

test("explicit part and operation owner history is appended once. Only the latest assignee has the duties", async (t) => {
  const f = await fixture(t);
  const { wes, wyatt, ryan } = f;
  const { itemId, occurrenceId } = await f.add("Bushing");
  const step = {
    id: crypto.randomUUID(),
    source: "in-house",
    assignee: "Ryan",
    assigneeId: ryan.id,
    details: [],
    title: "Turn",
  };
  ok(
    await f.call("/items/" + itemId + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: {
        operations: [step],
        quantity: null,
        rate: null,
        workOrders: true,
        builds: [],
      },
    }),
  );
  await f.transfer(wes, (r) => r.kind !== "project");
  const stale = await f.plan(wes, wyatt);
  assert.equal(stale.count, 2);
  await f.transfer(ryan, (r) => r.kind === "operation");
  assert.equal(await f.guard(stale), false);
  const renamed = await f.plan(wes, { ...wes, name: "Wesley" });
  assert.equal(renamed.count, 1);
  await f.db.batch(renamed.writes);
  assert.equal(await f.guard(renamed), false);
  const history = () =>
    f.db.sqlite
      .prepare("SELECT payload FROM company_activity ORDER BY sequence")
      .all()
      .map(({ payload }) => JSON.parse(payload));
  const prior = history();
  assert.equal(prior.at(-1).to.name, "Wesley");
  assert.equal(prior.at(-1).rename, true);
  const actual = await f.plan(
    { ...wes, name: "Wesley", aliases: ["Wes"] },
    wyatt,
  );
  await f.db.batch(actual.writes);
  assert.deepEqual(history().slice(0, -1), prior);
  assert.equal(history().at(-1).to.id, wyatt.id);
  const after = await f.list();
  assert.equal(after.records.find((r) => r.kind === "part").ownerId, wyatt.id);
  assert.equal(
    after.records.find((r) => r.kind === "operation").ownerId,
    ryan.id,
  );
  assert.equal((await f.plan(wes, null)).count, 0);
});

test("pending tests and project names move together while completed tests retain their original assignee", async (t) => {
  const f = await fixture(t);
  const { wes, ryan } = f;
  const active = await destination(f),
    closed = await destination(f, f.owner, "RES");
  for (const [test, status] of [
    [active, "in-progress"],
    [closed, "complete"],
  ]) {
    const developmentTest = {
      parentId: f.projectId,
      assigneeId: ryan.id,
      status,
    };
    f.db.sqlite
      .prepare("UPDATE engine_projects SET overview=? WHERE id=?")
      .run(JSON.stringify({ developmentTest }), test.projectId);
  }
  const move = await f.plan(ryan, wes);
  assert.equal(move.count, 4);
  await f.db.batch(move.writes);
  const metadata = ({ projectId }) =>
    JSON.parse(
      f.db.sqlite
        .prepare("SELECT overview FROM engine_projects WHERE id=?")
        .get(projectId).overview,
    ).developmentTest;
  assert.equal(metadata(active).assigneeId, wes.id);
  assert.equal(metadata(closed).assigneeId, ryan.id);
  assert.equal((await active.state()).project.owner_name, wes.name);
  assert.equal((await closed.state()).project.owner_name, wes.name);
});

test("an archived part with no other uses no longer requires a handoff", async (t) => {
  const f = await fixture(t);
  const { occurrenceId } = await f.add("Old shaft");
  await f.transfer(f.wes, (r) => r.kind === "part");
  assert.equal((await f.plan(f.wes, null)).count, 1);
  ok(await f.call("/occurrences/" + occurrenceId + "/archive", "POST"));
  const plan = await f.plan(f.wes, f.wyatt);
  assert.equal(plan.count, 0);
  assert.equal(plan.writes.length, 0);
});
