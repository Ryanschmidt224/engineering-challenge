import { nextDevelopmentPrefix } from "../assets/collection-numbers.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { developmentState } from "../functions/api/development.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { publishDesign } from "../assets/development-release.js";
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
  async function request(path, body) {
    const origin = "https://preview.example.test";
    const response = await handleProjectWorkspace(
      new Request(origin + "/api/project-engine" + path, {
        method: body ? "POST" : "GET",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      f.env,
      f.owner,
    );
    const value = await response.json();
    if (!response.ok)
      throw Object.assign(Error(value.error), { status: response.status });
    return value;
  }
  return { send, db: f.db, actor, request };
}
test("wizard previews do not claim numbers, and a conflicting claim aborts the whole batch", async (t) => {
  const { send, actor, db } = await setup(t);
  const numbers = await send("preview", { count: 3 });
  assert.deepEqual(numbers, ["HP - 100", "HP - 101", "HP - 102"]);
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
    "HP - 100",
    "HP - 102",
    "HP - 103",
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
    numbers: ["HP - 103"],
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
  assert.equal(w.items[1].details.part_number, "HP - 103");
  assert.deepEqual(await send("preview", { count: 1 }), ["HP - 104"]);
  const plan = await numberPlan(db, { owner_id: actor.ownerId, id: "test" });
  for (const n of ["HP - 101", "HP - 102", "HP - 102-Dev"])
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
  assert.equal(w.items[0].details.part_number, "HP - 102");
  assert.equal(w.history[0].items[2].name, "");
  assert.equal(w.history[1].items[0].name, "Housing C");
  await assert.rejects(
    send("restart", { rows: [{ version: "fake", action: "reuse", qty: 1 }] }),
    { status: 400 },
  );
  w = await send("restart", { rows: [] });
  assert.equal(w.items.length, 0);
  w = await send("reserve", { numbers: ["HP - 104"], names: ["Shaft"] });
  assert.equal(w.items[0].details.part_number, "HP - 104");
});
test("changing quantities revises the assembly only; restarting unchanged consumes no X", async (t) => {
  const { send } = await setup(t);
  await send("create", { name: "Chuck" });
  let w = await send("reserve", { numbers: ["HP - 100"], names: ["Jaw"] });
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

test("the first free number in each series skips aliases and fills gaps across restarts", async (t) => {
  const { send, request, db, actor } = await setup(t);
  const create = (part_number) =>
    request("/library", {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      confirmDuplicateName: true,
      details: { name: "Existing", part_number },
    });
  const mixed = { count: 4, assemblyCount: 2 };
  const before = await send("preview", mixed);
  assert.deepEqual(before, ["HP - 001", "HP - 002", "HP - 100", "HP - 101"]);
  await create("hp0001-Dev");
  await create("HP3");
  await create("HP0100");
  await create("HP102-Dev");
  const cmd = {
    name: "Mixed",
    ...mixed,
    names: ["Head", "Tail", "Cam", "Guide"],
  };
  await assert.rejects(send("collection", { ...cmd, numbers: before }), {
    status: 409,
  });
  assert.equal((await developmentState(db, actor)).spaces.length, 0);
  const numbers = await send("preview", mixed);
  assert.deepEqual(numbers, ["HP - 002", "HP - 004", "HP - 101", "HP - 103"]);
  const w = await send("collection", { ...cmd, numbers });
  assert.deepEqual(
    w.items.map((p) => !!p.details.is_assembly),
    [true, true, false, false],
  );
  await assert.rejects(create("hp00002-Dev"), { status: 409 });
  await assert.rejects(create("hp2"), { status: 409 });
  const copied = await send("preview", { count: 2, assemblies: [false, true] });
  assert.deepEqual(copied, ["HP - 104", "HP - 005"]);
  const next = await send("restart", {
    numbers: copied,
    rows: [2, 0].map((i) => ({
      action: "copy",
      version: w.items[i].version,
      qty: 1,
    })),
  });
  assert.deepEqual(
    next.items.map((p) => p.details.part_number),
    copied,
  );
  assert.equal(next.items[1].details.is_assembly, true);
  await send("restart", { rows: [] });
  assert.deepEqual(await send("preview", mixed), [
    "HP - 006",
    "HP - 007",
    "HP - 105",
    "HP - 106",
  ]);
});

test("collection metadata, links and typed CAD choices are optional and never imply a BOM", async (t) => {
  const { send, request, db, actor } = await setup(t);
  const [bracket] = (await request("/library")).items;
  const empty = {
    name: "Spare",
    ownerId: "p",
    number: "c100",
    names: [],
    numbers: [],
  };
  assert.deepEqual(await send("preview", { count: 0 }), []);
  const w = await send("collection", empty);
  assert.equal(w.ownerId, "p");
  assert.equal(w.number, "C100");
  assert.equal(w.items.length, 0);
  await assert.rejects(send("collection", empty), { status: 409 });
  await assert.rejects(
    send("collection", { ...empty, number: "", ownerId: "nonexistent" }),
    { status: 400 },
  );
  for (const refs of [[bracket.partId, bracket.partId], ["a".repeat(32)]])
    await assert.rejects(
      send("reserve", { names: [], refs }),
      /distinct|available/,
    );
  const linked = await send("reserve", { names: [], refs: [bracket.partId] });
  assert.equal(linked.items[0].name, bracket.name);
  assert.equal(linked.items[0].ref, bracket.partId);
  assert.equal(linked.items[0].details, undefined);
  assert.equal(linked.items[0].cad, undefined);
  await assert.rejects(
    send("reserve", { names: [], refs: [bracket.partId] }),
    /distinct/,
  );
  const mixed = { count: 3, assemblyCount: 1, prefix: "IT" };
  const numbers = await send("preview", mixed);
  assert.deepEqual(numbers, ["IT - 001", "IT - 100", "IT - 101"]);
  const cmd = {
    ...mixed,
    numbers,
    names: ["Indexer", "Plate", ""],
    cad: [true, false, false],
  };
  await assert.rejects(send("reserve", { ...cmd, cad: [true] }), {
    status: 400,
  });
  const reserved = await send("reserve", cmd);
  const [, assembly, part] = reserved.items;
  assert.equal(assembly.root, false);
  assert.equal(assembly.cad, true);
  assert.equal(part.cad, false);
  const proto = await send("prototype", {
    item: assembly.id,
    person: "p",
    operation: "Fit",
    qty: 1,
  });
  assert.deepEqual(proto.jobs[0].components, []);
  assert.equal(proto.jobs[0].item.root, true);
  const publish = (p) =>
    publishDesign({ items: [p], releases: [] }, [], request);
  await assert.rejects(
    publish({
      ...assembly,
      details: { ...assembly.details, is_assembly: false },
    }),
    { status: 409 },
  );
  const [released] = await publish(assembly);
  assert.equal(released.part_number, "IT - 001");
  assert.equal(released.is_assembly, true);
  assert.equal(released.components?.length || 0, 0);
  const [releasedPart] = await publish(part);
  assert.equal(releasedPart.part_number, "IT - 100");
  assert.equal(releasedPart.is_assembly, false);
  await send("releaseParts", {
    parts: [
      { version: assembly.version, partId: released.partId },
      { version: part.version, partId: releasedPart.partId },
    ],
  });
  const saved = (await developmentState(db, actor)).spaces[0];
  assert.equal(saved.releases[0].parts[0].number, "IT - 001");
  assert.equal(saved.items[1].details.is_assembly, true);
  assert.deepEqual(await send("preview", mixed), [
    "IT - 002",
    "IT - 102",
    "IT - 103",
  ]);
  const copy = await send("create", { name: "Another collection" });
  assert.equal(copy.items[0].ref, bracket.partId);
  assert.deepEqual(
    copy.items.slice(1).map((p) => p.details.part_number),
    ["IT - 002", "IT - 102", "IT - 103"],
  );
  assert.equal(copy.items[1].details.is_assembly, true);
  assert.equal(copy.items[1].cad, false);
  const changed = await send("edit", {
    space: saved.id,
    item: assembly.id,
    name: "Smaller indexer",
    qty: 1,
  });
  assert.equal(changed.id, copy.id);
  const original = (await developmentState(db, actor)).spaces.find(
    (s) => s.id === saved.id,
  );
  assert.equal(original.items[1].details.part_number, "IT - 003");
  assert.equal(original.items[1].details.is_assembly, true);
  assert.equal(original.releases[0].parts[0].number, "IT - 001");
  assert.equal(original.jobs[0].item.details.part_number, "IT - 001");
});

test("team-off workspaces can create an unassigned collection", async (t) => {
  const { send, db, actor } = await setup(t);
  db.sqlite.exec(
    "UPDATE website_settings SET value=json_set(value,'$.showTeam',json('false')) WHERE id='global'",
  );
  assert.equal((await developmentState(db, actor)).team, false);
  const cmd = { name: "Design", names: [], numbers: [] };
  await assert.rejects(send("collection", { ...cmd, ownerId: "p" }), {
    status: 403,
  });
  assert.equal((await send("collection", cmd)).ownerId, undefined);
});

test("an exhausted assembly range never spills into the part series", async (t) => {
  const { send } = await setup(t);
  const args = { count: 99, assemblyCount: 99 };
  const numbers = await send("preview", args);
  assert.equal(numbers.at(-1), "HP - 099");
  await send("collection", {
    ...args,
    numbers,
    names: Array(99).fill(""),
    name: "All assemblies",
  });
  await assert.rejects(
    send("preview", { count: 1, assemblyCount: 1 }),
    /001–099/,
  );
  assert.deepEqual(await send("preview", { count: 1 }), ["HP - 100"]);
});

test("renaming a development collection preserves its part numbers and revisions", async (t) => {
  const { send } = await setup(t);
  const numbers = await send("preview", { count: 1 });
  const before = await send("collection", {
    name: "Guide",
    numbers,
    names: ["Jaw"],
  });
  await assert.rejects(send("renameCollection", { name: " " }), {
    status: 400,
  });
  const after = await send("renameCollection", { name: "Guide fixture" });
  assert.deepEqual(after, { ...before, name: "Guide fixture" });
});

test("development prefixes advance only after save and preserve case on release", async (t) => {
  const { send, request } = await setup(t);
  const prefix = nextDevelopmentPrefix([]);
  assert.equal(prefix, "DevAA");
  const numbers = await send("preview", { prefix, count: 2 });
  assert.deepEqual(numbers, ["DevAA - 100", "DevAA - 101"]);
  const w = await send("collection", {
    prefix,
    numbers,
    name: "Guide",
    names: ["Jaw", "Cam"],
  });
  assert.equal(nextDevelopmentPrefix([w]), "DevAB");
  const [part] = await publishDesign(
    { items: [w.items[1]], releases: [] },
    [],
    request,
  );
  assert.equal(part.part_number, "DevAA - 101");
});
