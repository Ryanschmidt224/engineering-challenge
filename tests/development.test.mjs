import { database } from "../functions/api/site-data-backup.js";
import { TestD1 } from "./helpers/d1.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { developmentState as state } from "../functions/api/development.js";
import { publishDesign } from "../assets/development-release.js";
test("drafts, prototypes and real part releases remain separate and replay safely", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const actor = {
    ownerId: f.owner.id,
    admin: true,
    personId: "p1",
    directory: {
      people: [
        { id: "p1", name: "Alex" },
        { id: "p2", name: "Pat" },
      ],
    },
  };
  const team = { ...actor, admin: false, personId: "p2" };
  const other = { ...actor, ownerId: "someone-else" };
  const request = async (path, data) => {
    const origin = "https://preview.example.test";
    const r = await handleProjectWorkspace(
      new Request(origin + "/api/project-engine" + path, {
        method: data ? "POST" : "GET",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
      f.env,
      f.owner,
    );
    const value = await r.json();
    assert.equal(r.status, 200, JSON.stringify(value).slice(0, 200));
    return value;
  };
  const library = async () => (await request("/library")).items;
  const before = (await library()).length;
  let store = await state(f.db, actor);
  const send = async (action, fields = {}, user = actor) => {
    store = await state(f.db, user, {
      owner: store.owner,
      revision: store.revision,
      space: store.spaces[0]?.id,
      action,
      ...fields,
    });
    return store.spaces[0];
  };
  await send("create", { name: "Guide" });
  await assert.rejects(
    send("add", { name: "Forbidden", qty: 1 }, team),
    /Engineering/,
  );
  let w = await send("add", {
    name: "Jaw",
    qty: 4,
    material: "Ceramic",
    notes: "Inspect all four.",
  });
  const item = w.items[1].id;
  w = await send("prototype", {
    person: "p2",
    item,
    operation: "Grind",
    qty: 4,
  });
  w = await send("edit", {
    item,
    name: "New jaw",
    qty: 4,
    material: "Alumina",
  });
  assert.equal(w.jobs[0].item.name, "Jaw");
  w = await send(
    "status",
    { job: w.jobs[0].id, status: "Completed", result: "OK" },
    team,
  );
  assert.equal(w.jobs[0].result, "OK");
  const restored = new TestD1();
  t.after(() => restored.close());
  for await (const entry of database(f.db, { automatic: true })) {
    if (entry.type === "schema")
      restored.sqlite.exec(
        entry.objects.find((o) => o.name === "development_workspaces").sql,
      );
    if (entry.table === "development_workspaces") {
      const { owner, revision, payload } = entry.value;
      await restored
        .prepare(
          "INSERT INTO development_workspaces(owner,revision,payload) VALUES(?,?,?)",
        )
        .bind(owner, revision, payload)
        .run();
    }
  }
  assert.deepEqual((await state(restored, actor)).spaces, store.spaces);

  assert.equal((await state(f.db, other)).spaces.length, 0);
  await assert.rejects(
    state(f.db, actor, { action: "create", owner: actor.ownerId, revision: 0 }),
    /changed/,
  );
  assert.equal((await library()).length, before);
  const released = await publishDesign(w, await library(), request);
  assert.equal(released[0].components[0].quantity, 4);
  assert.equal(released[0].components[0].partId, released[1].partId);
  await publishDesign(w, await library(), request);
  assert.equal((await library()).length, before + 2);
  w = await send("published", { parts: released.map((r) => r.partId) });
  w = await send("edit", { item, name: "Jaw B", qty: 2 });
  const next = await publishDesign(w, await library(), request);
  assert.notEqual(next[0].partId, released[0].partId);
  assert.equal(next[0].components[0].quantity, 2);
  assert.equal(
    (await library()).find((x) => x.partId === released[0].partId).components[0]
      .quantity,
    4,
  );
});

test("a standalone draft reserves both spellings, releases once at A and never renumbers a prototype", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const actor = {
    ownerId: f.owner.id,
    admin: true,
    personId: "p",
    directory: { people: [{ name: "Pat", id: "p" }] },
  };
  let snapshot = await state(f.db, actor);
  async function send(action, values = {}) {
    snapshot = await state(f.db, actor, {
      owner: f.owner.id,
      revision: snapshot.revision,
      action,
      ...values,
    });
    return snapshot.spaces[0];
  }
  const create = (part_number) =>
    send("create", {
      name: "Jaw guide",
      assignNumber: false,
      details: {
        part_number,
        short_name: "Guide",
        fields: { supply: "purchased", purchase_type: "off_the_shelf" },
      },
    });
  const path = "https://preview.example.test";
  async function api(route, body) {
    const response = await handleProjectWorkspace(
      new Request(path + "/api/project-engine" + route, {
        method: body ? "POST" : "GET",
        headers: { origin: path, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      f.env,
      f.owner,
    );
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(Error(data.error), { status: response.status });
    return data;
  }
  const manual = (part_number) =>
    api("/library", {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      details: { name: "Other", part_number },
      assignNumber: false,
    });
  await assert.rejects(create("NR100"), /reserved/);
  let w = await create("hp103-dev");
  const initial = w.items[0];
  assert.equal(initial.details.part_number, "HP103");
  assert.equal(initial.devRevision, 1);
  await assert.rejects(create("HP0103"), /reserved/);
  for (const n of ["hp103", "HP0103", "HP103-DEV"])
    await assert.rejects(manual(n), { status: 409 });
  const library = async () => (await api("/library")).items;
  const origin = { space: w.id, item: initial.id };
  await send("prototype", {
    ...origin,
    person: "p",
    operation: "Grind",
    qty: 1,
  });
  w = await send("edit", { ...origin, name: "Jaw guide", material: "Ceramic" });
  assert.equal(w.items[0].devRevision, 2);
  assert.equal(w.jobs[0].item.devRevision, 1);
  assert.equal(w.jobs[0].item.root, false);
  assert.equal(w.items[0].details.part_number, "HP103");
  await assert.rejects(
    publishDesign({ items: [initial], releases: [] }, await library(), api),
    { status: 409 },
  );
  const [part] = await publishDesign(w, await library(), api);
  assert.equal(part.part_number, "HP103");
  assert.equal(part.revision_level, 1);
  assert.equal(part.short_name, "Guide");
  assert.equal(
    (await publishDesign(w, await library(), api))[0].partId,
    part.partId,
  );
  await send("published", { space: w.id, parts: [part.partId] });
  await assert.rejects(manual("HP103"), { status: 409 });
  const copy = await send("create", { space: w.id, name: "Jaw guide copy" });
  assert.equal(copy.items[0].details.part_number, "IT1000");
  assert.equal(copy.items[0].devRevision, 1);
  const hints = (await api("/library?numberHints=1")).hints;
  assert.equal(hints.find((x) => x.prefix === "IT").number, "IT1001");
  const ordinary = await api("/library", {
    operationId: crypto.randomUUID(),
    expectedRevision: null,
    details: { name: "Other" },
  });
  assert.equal(
    (await library()).find((x) => x.itemId === ordinary.itemId).part_number,
    "IT1001",
  );
});
