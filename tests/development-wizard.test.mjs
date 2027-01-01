import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { developmentState } from "../functions/api/development.js";
import { numberPlan } from "../functions/api/project-part-numbers.js";
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const actor = {
    ownerId: f.owner.id,
    admin: true,
    personId: "p",
    directory: { people: [{ id: "p", name: "Pat" }] },
  };
  let data = await developmentState(f.db, actor);
  const send = async (action, body = {}) => {
    const result = await developmentState(f.db, actor, {
      owner: actor.ownerId,
      revision: data.revision,
      space: data.spaces[0]?.id,
      prefix: "HP",
      action,
      ...body,
    });
    if (action === "preview") return result.numbers;
    data = result;
    return data.spaces[0];
  };
  return { send, db: f.db, actor };
}
test("wizard previews do not claim numbers, and a conflicting claim aborts the whole batch", async (t) => {
  const { send, actor, db } = await setup(t);
  const numbers = await send("preview", { count: 3 });
  assert.deepEqual(numbers, ["HP100", "HP101", "HP102"]);
  assert.deepEqual(await send("preview", { count: 3 }), numbers);
  const cmd = { name: "Guide", numbers, names: ["Housing", "", "Cam"] };
  await send("create", {
    assignNumber: false,
    details: { part_number: "HP0101" },
    name: "Existing",
  });
  await assert.rejects(send("collection", cmd), { status: 409 });
  assert.equal((await developmentState(db, actor)).spaces.length, 1);
  assert.deepEqual(await send("preview", { count: 3 }), [
    "HP100",
    "HP102",
    "HP103",
  ]);
  await assert.rejects(send("collection", { ...cmd, revision: 0 }), {
    status: 409,
  });
  await assert.rejects(send("preview", { count: 501 }), { status: 400 });
  await assert.rejects(send("preview", { count: 3, prefix: "###" }), {
    status: 400,
  });
  await assert.rejects(
    developmentState(
      db,
      { ...actor, admin: false },
      { action: "collection", ...cmd, owner: actor.ownerId, revision: 1 },
    ),
    { status: 403 },
  );
});
test("restart retains abandoned, unnamed and copied numbers, old X levels and immutable prototype records", async (t) => {
  const { send, db, actor } = await setup(t);
  const numbers = await send("preview", { count: 3 });
  let w = await send("collection", {
    name: "Guide",
    numbers,
    names: ["Housing", "Cam", ""],
  });
  const [housing, cam, reserved] = w.items;
  assert.equal(reserved.reserved, true);
  await assert.rejects(
    send("prototype", {
      item: reserved.id,
      qty: 1,
      operation: "Test",
      person: "p",
    }),
    { status: 400 },
  );
  w = await send("prototype", {
    item: housing.id,
    qty: 1,
    operation: "Fit",
    person: "p",
  });
  w = await send("edit", { item: housing.id, name: "Housing B", qty: 1 });
  assert.equal(w.items[0].devRevision, 2);
  w = await send("restart", {
    concept: "Smaller",
    notes: { reason: "Spacing" },
    numbers: ["HP103"],
    rows: [
      { version: housing.version, action: "revise", qty: 2 },
      { version: cam.version, action: "copy", qty: 1, name: "Second cam" },
    ],
  });
  assert.equal(w.dev, 2);
  assert.equal(w.history[0].items[0].devRevision, 2);
  assert.equal(w.history[0].notes.reason, "Spacing");
  assert.equal(w.jobs[0].item.name, "Housing");
  assert.equal(w.jobs[0].disposition, "Review");
  assert.equal(w.items[0].devRevision, 1);
  assert.equal(w.items[1].details.part_number, "HP103");
  assert.deepEqual(await send("preview", { count: 1 }), ["HP104"]);
  const plan = await numberPlan(db, { owner_id: actor.ownerId, id: "test" });
  for (const n of ["HP101", "HP102", "HP102-Dev"])
    assert.throws(() => plan.checkNumber(n), /belongs/);
  await assert.rejects(
    numberPlan(db, { owner_id: actor.ownerId, id: "test" }, reserved.version),
    /changed/,
  );
  w = await send("edit", { item: housing.id, name: "Housing C", qty: 2 });
  assert.equal(w.items[0].devRevision, 3);
  w = await send("restart", {
    rows: [{ action: "reuse", version: reserved.version, qty: 1 }],
  });
  assert.equal(w.dev, 3);
  assert.equal(w.items[0].reserved, true);
  w = await send("edit", { item: reserved.id, name: "Jaw", qty: 1 });
  assert.equal(w.items[0].devRevision, 1);
  assert.equal(w.items[0].details.part_number, "HP102");
  assert.equal(w.history[0].items[2].name, "");
  assert.equal(w.history[1].items[0].name, "Housing C");
  await assert.rejects(
    send("restart", { rows: [{ version: "fake", action: "reuse", qty: 1 }] }),
    { status: 400 },
  );
  w = await send("restart", { rows: [] });
  assert.equal(w.items.length, 0);
  w = await send("reserve", { numbers: ["HP104"], names: ["Shaft"] });
  assert.equal(w.items[0].details.part_number, "HP104");
});
test("changing quantities revises the assembly only; restarting unchanged consumes no X", async (t) => {
  const { send } = await setup(t);
  await send("create", { name: "Chuck" });
  let w = await send("reserve", { numbers: ["HP100"], names: ["Jaw"] });
  const jaw = w.items[1];
  w = await send("edit", { name: "Jaw", qty: 3, item: jaw.id });
  assert.equal(w.items[1].version, jaw.version);
  assert.equal(w.items[0].devRevision, 3);
  w = await send("restart", {
    rows: [{ action: "reuse", version: jaw.version, qty: 3 }],
  });
  assert.equal(w.items[0].devRevision, 3);
  w = await send("restart", { rows: [] });
  assert.equal(w.items[0].devRevision, 4);
});
