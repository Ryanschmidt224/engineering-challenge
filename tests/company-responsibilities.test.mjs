import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import {
  loadDirectory,
  saveDirectory,
} from "../functions/api/team-directory.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";

async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Bearing carrier", { quantity: 3 });
  const call = async (data, owner = f.owner, query = "") => {
    const request = new Request(
      engineOrigin + "/api/project-engine/responsibilities" + query,
      {
        method: data ? "POST" : "GET",
        headers: { origin: engineOrigin, "content-type": "application/json" },
        ...(data && { body: JSON.stringify(data) }),
      },
    );
    const response = await handleProjectWorkspace(request, f.env, owner);
    return { status: response.status, result: await response.json() };
  };
  return {
    f,
    part,
    call,
    read: async (owner) => ok(await call(undefined, owner)),
    write: async (body) => ok(await call(body)),
  };
}

const person = (view, name) => view.people.find((p) => p.name === name).id;
const record = (view, id) => view.records.find((r) => r.id === id);
const first = (view, kind) => view.records.find((r) => r.kind === kind);
const command = (view, action, fields) => ({
  revision: view.revision,
  operationId: crypto.randomUUID(),
  action,
  ...fields,
});
const transfer = (view, ids, name, note = "") =>
  command(view, "transfer", { ids, ownerId: person(view, name), note });

test("a shared part and its operation can move together without changing either placement or the operator", async (t) => {
  const { f, part, read, write } = await setup(t);
  const operation = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    assignee: "Wyatt",
    assigneeId: person(await read(), "Wyatt"),
    details: [],
  };
  ok(
    await f.call("/items/" + part.itemId + "/manufacturing", "PATCH", {
      plan: { ...emptyManufacturing(), operations: [operation] },
      occurrenceId: part.occurrenceId,
    }),
  );
  const other = await destination(f);
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
    }),
  );
  const state = async () => ok(await f.call("/state"));
  const before = await state(),
    pinned = await other.state();
  const view = await read();
  const item = first(view, "part"),
    op = first(view, "operation");
  const project = view.records.find(
    (r) => r.kind === "project" && r.projectId === f.projectId,
  );
  assert.equal(view.records.filter((r) => r.kind === "part").length, 1);
  assert.deepEqual(
    item.uses.map((u) => u.projectId).sort(),
    [f.projectId, other.projectId].sort(),
  );
  assert.equal(item.ownerId, null);
  assert.equal(op.ownerId, null);
  assert.equal(op.assignedTo, "Wyatt");
  assert.equal(project.ownerId, person(view, "Ryan"));
  const assigned = await write(transfer(view, [item.id, op.id], "Ryan"));
  const projectOnly = await write(transfer(assigned, [project.id], "Wes"));
  assert.equal(record(projectOnly, project.id).ownerId, person(view, "Wes"));
  assert.equal(record(projectOnly, op.id).parentId, item.id);
  assert.equal(record(projectOnly, op.id).parentOwnerId, person(view, "Ryan"));
  for (const row of [item, op])
    assert.equal(record(projectOnly, row.id).ownerId, person(view, "Ryan"));

  const note = "Review the setup with the next batch.";
  const move = transfer(projectOnly, [item.id, op.id], "Wes", note);
  await write(move);
  await write(move);
  const saved = await read();
  for (const row of [item, op]) {
    const updated = record(saved, row.id);
    assert.equal(updated.ownerId, person(view, "Wes"));
    assert.equal(updated.activity.filter((e) => e.note === note).length, 1);
  }
  assert.equal(record(saved, op.id).assignedTo, "Wyatt");
  assert.equal(record(saved, op.id).parentOwnerId, person(view, "Wes"));
  const after = await state();
  assert.equal(after.project.owner_name, "Wes");
  assert.notEqual(after.project.revision, before.project.revision);
  assert.equal((await other.state()).project.owner_name, "Ryan");
  assert.deepEqual(after.items, before.items);
  assert.deepEqual(after.occurrences, before.occurrences);
  assert.deepEqual(after.part_numbers, before.part_numbers);
  assert.deepEqual((await other.state()).items, pinned.items);
});

test("a flag follows its owner, keeps its author's name through directory changes and resolves once", async (t) => {
  const { f, read, write } = await setup(t);
  const view = await read(),
    id = first(view, "part").id;
  const note = "Check the chamfer before the next run.";
  const flag = command(view, "flag", { id, level: "before_manufacture", note });
  const flagged = await write(flag);
  await write(flag);
  const [saved] = record(flagged, id).flags;
  assert.equal(saved.note, note);
  assert.equal(saved.level, flag.level);
  assert.equal(saved.author, "Ryan");
  const moved = await write(transfer(flagged, [id], "Wes"));
  assert.deepEqual(record(moved, id).flags, [saved]);
  const directory = await loadDirectory(f.env, f.owner.id);
  for (const p of directory.data.people) {
    if (p.name === "Wyatt") continue;
    p.aliases.push(p.name);
    p.name += " Smith";
    p.departments = ["Inspection"];
  }
  await saveDirectory(f.env, directory);
  const renamed = await read();
  assert.equal(renamed.personId, person(view, "Ryan"));
  assert.equal(first(renamed, "project").ownerId, person(view, "Ryan"));
  assert.equal(record(renamed, id).ownerId, person(view, "Wes"));
  assert.equal(record(renamed, id).ownerName, "Wes Smith");
  assert.deepEqual(record(renamed, id).flags, [saved]);
  const resolve = command(renamed, "resolve", { id, flagId: saved.id });
  const resolved = await write(resolve);
  await write(resolve);
  assert.deepEqual(record(resolved, id).flags, []);
  assert.deepEqual(
    record(await read(), id).activity,
    record(resolved, id).activity,
  );
});

test("a stale or cross-company selection rejects the entire handoff", async (t) => {
  const { f, read, call, write } = await setup(t);
  const outsider = { id: "other-owner" };
  await destination(f, outsider);
  const own = await read(),
    other = await read(outsider);
  assert.ok(own.workspaceId);
  assert.notEqual(other.workspaceId, own.workspaceId);
  assert.equal(
    other.records.some((r) => r.projectId === f.projectId),
    false,
  );
  const foreignId = first(other, "project").id,
    id = first(own, "part").id;
  const mixed = transfer(own, [id, foreignId], "Wes");
  const wrongPerson = {
    ...transfer(own, [id], "Wes"),
    ownerId: other.personId,
  };
  for (const invalid of [mixed, wrongPerson]) {
    const result = await call(invalid);
    assert.ok([400, 403, 404, 409].includes(result.status));
    assert.equal(record(await read(), id).ownerId, null);
  }
  const stale = transfer(own, [id], "Wes");
  const updated = await write(transfer(own, [id], "Wyatt"));
  assert.equal((await call(stale)).status, 409);
  assert.equal(record(await read(), id).ownerId, person(updated, "Wyatt"));
  assert.deepEqual((await read(outsider)).records, other.records);
});

test("a new project placement invalidates the old handoff preview, and a command ID cannot be reused for different work", async (t) => {
  const { f, part, read, call, write } = await setup(t);
  const target = await destination(f);
  const view = await read();
  const id = first(view, "part").id;
  const move = transfer(view, [id], "Wes");
  ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
    }),
  );
  assert.equal((await call(move)).status, 409);
  const fresh = await read();
  assert.equal(record(fresh, id).ownerId, null);
  assert.equal(record(fresh, id).uses.length, 2);
  const accepted = transfer(fresh, [id], "Wes");
  const moved = await write(accepted);
  const replacement = {
    ...transfer(moved, [id], "Wyatt"),
    operationId: accepted.operationId,
  };
  assert.equal((await call(replacement)).status, 409);
  assert.equal(record(await read(), id).ownerId, person(moved, "Wes"));
});

test("competing handoffs have one winner across the project label, part and activity history", async (t) => {
  const { f, read, call } = await setup(t);
  const view = await read();
  const ids = [first(view, "project").id, first(view, "part").id];
  const names = ["Wes", "Wyatt"];
  const attempts = await Promise.all(
    names.map((name) => call(transfer(view, ids, name, "Handoff to " + name))),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const winner = names[attempts.findIndex((r) => r.status === 200)];
  const saved = await read();
  assert.equal(ok(await f.call("/state")).project.owner_name, winner);
  for (const id of ids) {
    const row = record(saved, id);
    assert.equal(row.ownerId, person(view, winner));
    assert.deepEqual(
      row.activity.map((e) => e.note),
      ["Handoff to " + winner],
    );
  }
});

test("company IDs and history survive renumbering and checks detect changed handoffs in a restored copy", async (t) => {
  const { f, read, write } = await setup(t);
  const view = await read(),
    part = first(view, "part");
  const handoff = await write(
    transfer(view, [part.id], "Wes", "Keep the original drawing"),
  );
  const flag = await write(
    command(handoff, "flag", {
      id: part.id,
      level: "now",
      note: "Check the relief",
    }),
  );
  const plan = ok(await f.call("/renumber"));
  ok(await f.call("/renumber", "POST", plan));
  const current = await read(),
    updated = record(current, part.id);
  assert.equal(current.workspaceId, view.workspaceId);
  assert.notEqual(part.number, updated.number);
  assert.equal(updated.ownerId, person(view, "Wes"));
  assert.deepEqual(updated.flags, record(flag, part.id).flags);
  assert.deepEqual(updated.activity, record(flag, part.id).activity);
  const { checkRecoveryMigration } =
    await import("../scripts/recovery/migration-check.mjs");
  const { migrateWorkshop } =
    await import("../functions/api/workshop-migrations.js");
  await migrateWorkshop(f.db);
  assert.equal(
    (await checkRecoveryMigration(f.db, f.env.PHOTOS)).matched,
    true,
  );
  await assert.rejects(
    checkRecoveryMigration(f.db, f.env.PHOTOS, () =>
      f.db.sqlite.exec("UPDATE company_activity SET payload='{}'"),
    ),
    /company_activity/,
  );
});

for (const count of [1, 2])
  test(
    "Workshop flags " +
      (count === 1
        ? "follow the first verified import"
        : "stay separate when two copies need review"),
    async (t) => {
      const { f, read, write } = await setup(t);
      const { initializeWorkshop } =
        await import("../functions/api/workshop-db.js");
      await initializeWorkshop(f.db);
      f.db.sqlite
        .exec(`INSERT INTO workshop_families(id,name) VALUES('pads','Pads');
 INSERT INTO workshop_products(id,family_id,name) VALUES('legacy-pad','pads','Stock pad');`);
      const view = await read(),
        orig = view.records.find(
          (r) => r.workshopOnly && r.productId === "legacy-pad",
        );
      assert(orig);
      await write(
        command(view, "flag", {
          id: orig.id,
          level: "info",
          note: "Review the vendor drawing",
        }),
      );
      for (let i = 0; i < count; i++)
        ok(
          await f.call("/workshop-items", "POST", {
            selection: {
              familyId: "pads",
              productId: "legacy-pad",
              expectedFamilyRevision: 1,
              expectedProductRevision: 1,
            },
            confirmDuplicateName: true,
          }),
        );
      const after = await read(),
        current = record(after, orig.id);
      assert.equal(current.flags[0].note, "Review the vendor drawing");
      if (count === 1) {
        assert.equal(current.workshopOnly, false);
        assert(current.number.startsWith("MX"));
        assert.equal(current.uses.length, 1);
      } else {
        assert.equal(current.workshopOnly, true);
        assert.equal(current.needsReview, true);
        const copies = after.records.filter(
          (r) => r.productId === "legacy-pad" && !r.workshopOnly,
        );
        assert.equal(copies.length, 2);
        assert(copies.every((r) => r.needsReview && !r.flags.length));
      }
      assert.deepEqual(await read(), after);
    },
  );

test("issued operation evidence separates responsibility, operator, signer and tooling versions", async (t) => {
  const { f, part, read, write } = await setup(t);
  const path = "/items/" + part.itemId;
  const op = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    assignee: "Wyatt",
    details: [
      { id: crypto.randomUUID(), kind: "tool", value: "Boring head" },
      { id: crypto.randomUUID(), kind: "procedure", value: "Locate on face" },
    ],
  };
  const save = () =>
    f
      .call(path + "/manufacturing", "PATCH", {
        occurrenceId: part.occurrenceId,
        plan: { ...emptyManufacturing(), workOrders: true, operations: [op] },
      })
      .then(ok);
  const release = async () => {
    const { releaseId } = ok(
      await f.call(path + "/releases", "POST", {
        occurrenceId: part.occurrenceId,
        whatChanged: "Datum",
        whyChanged: "Fit",
      }),
    );
    return path + "/releases/" + releaseId;
  };
  await save();
  const view = await read(),
    operation = first(view, "operation");
  await write(transfer(view, [operation.id], "Wes"));
  const firstPath = await release();
  await write(transfer(await read(), [operation.id], "Ryan"));
  const get = async (path) => ok(await f.call(path)).operations[0];
  const issued = await get(firstPath);
  assert.equal(issued.owner, "Wes");
  assert.equal(issued.ownerId, person(view, "Wes"));
  assert.equal(issued.approvedAt, "");
  assert.deepEqual([issued.instructionLevel, issued.toolingLevel], [1, 1]);
  op.details[0].value = "Reamer";
  await save();
  const second = await get(await release());
  assert.equal(second.owner, "Ryan");
  assert.deepEqual([second.instructionLevel, second.toolingLevel], [1, 2]);
  op.details[1].value = "Locate on bore";
  await save();
  const third = await get(await release());
  assert.deepEqual([third.instructionLevel, third.toolingLevel], [2, 2]);
  assert.deepEqual(await get(firstPath), issued);
});

test("Parts bulk transfers resolve one directory revision without exposing notes or changing projects", async (t) => {
  const { f, read, call, write } = await setup(t);
  const { initializeWorkshop } =
    await import("../functions/api/workshop-db.js");
  await initializeWorkshop(f.db);
  f.db.sqlite
    .exec(`INSERT INTO workshop_families(id,name) VALUES('sleeves','Sleeves');
    INSERT INTO workshop_products(id,family_id,name) VALUES('legacy-sleeve','sleeves','Test sleeve');`);
  const indexed = (data) => call(data, f.owner, "?view=part-owner-index");
  const initial = await read();
  const flagged = await write(
    command(initial, "flag", {
      id: first(initial, "part").id,
      level: "info",
      note: "Check drawing",
    }),
  );
  const index = ok(await indexed());
  assert.deepEqual(Object.keys(index).sort(), [
    "accountName",
    "records",
    "revision",
  ]);
  assert.equal(index.records.length, 2);
  assert.deepEqual(Object.keys(index.records.find((r) => r.partId)).sort(), [
    "id",
    "ownerId",
    "partId",
  ]);
  const product = index.records.find((r) => r.productId);
  assert.equal(product.sourceRevision, "legacy-sleeve:1");
  assert.equal(index.revision, flagged.revision);
  const project = first(flagged, "project");
  const ids = index.records.map((r) => r.id);
  const mixed = transfer(flagged, [...ids, project.id], "Wyatt");
  assert.equal((await indexed(mixed)).status, 400);
  const move = transfer(flagged, ids, "Wes");
  const together = ok(await indexed(move));
  assert(
    together.records.every((row) => row.ownerId === person(flagged, "Wes")),
  );
  assert.deepEqual(ok(await indexed(move)), together);
  assert.equal((await indexed(transfer(flagged, ids, "Wyatt"))).status, 409);
  const final = await read();
  assert.deepEqual(record(final, project.id), project);
  for (const id of ids) {
    const part = record(final, id);
    assert.equal(part.ownerName, "Wes");
    assert.deepEqual(part.flags, record(flagged, id).flags);
    assert.equal(
      part.activity.filter((a) => a.action === "transfer").length,
      1,
    );
  }
});
