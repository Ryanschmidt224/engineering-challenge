import test from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { partOrganization } from "../functions/api/part-organization.js";
import { libraryDirectory } from "../functions/api/item-library.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { TestR2 } from "./helpers/r2.mjs";
import worker from "../worker.js";

const endpoint = engineOrigin + "/api/project-engine/part-organization";
function client(bucket, owner, db) {
  return async (body, status = 200) => {
    const request = new Request(
      endpoint,
      body
        ? {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {},
    );
    const response = await partOrganization(request, bucket, owner, db);
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result).slice(0, 240));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return result;
  };
}

test("part organization isolates owners, rejects stale and malformed saves and never accepts anonymous writes", async () => {
  const bucket = new TestR2(),
    owner = client(bucket, "owner"),
    other = client(bucket, "other");
  const data = await owner();
  const saved = await owner({
    ...data,
    commonStock: ["catalog:abc"],
    collections: [
      {
        id: "testing",
        name: "Testing",
        description: "",
        partIds: ["catalog:abc"],
      },
    ],
  });
  await owner(data, 409);
  await other(saved, 409);
  assert.deepEqual((await other()).commonStock, []);
  await owner(
    { ...saved, collections: [...saved.collections, ...saved.collections] },
    400,
  );
  await owner({ ...saved, commonStock: ["", "item"] }, 400);
  assert.deepEqual(await owner(), saved);
  const denied = await worker.fetch(
    new Request(endpoint, { method: "PUT", headers: { origin: engineOrigin } }),
    { PHOTOS: bucket },
    {},
  );
  assert.equal(denied.status, 401);
});

test("seed existing builds once, preserve repeated BOM quantities, allow removing a collection without affecting engineering", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const root = await f.add("Gearbox", { assembly: true });
  const part = await f.add("Bolt", { parent: root.occurrenceId, quantity: 4 });
  const later = await f.add("Fixture");
  const org = client(f.env.PHOTOS, f.owner.id, f.db);
  const data = await org();
  const directory = await libraryDirectory(f.db, f.owner.id);
  const bolt = directory.items.find((p) => p.itemId === part.itemId);
  assert.equal(data.collections.length, 1);
  assert.ok(data.collections[0].partIds.includes(bolt.partId));
  assert.ok(data.collections[0].partIds.includes("workspace:" + f.projectId));
  assert.equal(data.commonStock.length, 0);
  assert.equal(
    directory.items.find((p) => p.itemId === root.itemId).components[0]
      .quantity,
    4,
  );
  const before = f.revision();
  await org({
    ...data,
    collections: [],
    pinned: [bolt.partId],
    commonStock: [bolt.partId],
  });
  assert.deepEqual((await org()).collections, []);
  assert.equal((await f.call("/state")).result.project.revision, before);
  assert.ok(
    (await libraryDirectory(f.db, f.owner.id)).items.some(
      (p) => p.itemId === later.itemId,
    ),
  );
});

test("a previously unnumbered catalog reference follows its first numbered part, preserving common stock and collection membership", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(
    "INSERT INTO workshop_families(id,name) VALUES ('pins','Pins'); INSERT INTO workshop_products(id,family_id,name) VALUES ('pin','pins','10 mm pin');",
  );
  const org = client(f.env.PHOTOS, f.owner.id, f.db),
    data = await org();
  data.commonStock.push("catalog:pin");
  data.pinned.push("catalog:pin");
  data.collections[0].partIds.push("catalog:pin");
  await org(data);
  const made = ok(
    await f.call("/workshop-items", "POST", {
      selection: {
        familyId: "pins",
        productId: "pin",
        expectedFamilyRevision: 1,
        expectedProductRevision: 1,
      },
    }),
  );
  const numbered = (await libraryDirectory(f.db, f.owner.id)).items.find(
    (p) => p.itemId === made.itemId,
  );
  const refreshed = await org();
  assert.deepEqual(refreshed.pinned, [numbered.partId]);
  assert.deepEqual(refreshed.commonStock, [numbered.partId]);
  assert.ok(refreshed.collections[0].partIds.includes(numbered.partId));
});

test("a standalone parent can include an existing workspace child and be reused without chaining or duplicating its identity", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const old = await f.add("Purchased hub");
  async function post(path, details, expectedRevision = null) {
    const res = await handleProjectWorkspace(
      new Request(engineOrigin + "/api/project-engine/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...details,
          operationId: crypto.randomUUID(),
          expectedRevision,
        }),
      }),
      f.env,
      f.owner,
    );
    return ok({ status: res.status, result: await res.json() });
  }
  const created = await post("library", {
    details: { name: "Standalone rotor" },
  });
  const directory = async () => await libraryDirectory(f.db, f.owner.id);
  const list = await directory(),
    parent = list.items.find((p) => p.itemId === created.itemId),
    hub = list.items.find((p) => p.itemId === old.itemId);
  await post(
    "projects/" + parent.projectId + "/library-items",
    {
      parentId: parent.occurrenceId,
      autoAssembly: true,
      sourcePartId: hub.partId,
      build: { quantity: 2 },
    },
    parent.destinationRevision,
  );
  const current = await directory(),
    rotor = current.items.find((p) => p.itemId === parent.itemId);
  assert.equal(rotor.part_number, parent.part_number);
  assert.equal(rotor.components[0].partId, hub.partId);
  assert.equal(rotor.components[0].quantity, 2);
  const dest = await destination(f);
  const result = ok(await dest.use({ sourcePartId: parent.partId }));
  assert.equal(result.placed, 2);
  const after = await directory();
  assert.equal(after.items.filter((p) => p.partId === hub.partId).length, 1);
  assert.ok(
    after.items
      .find((p) => p.partId === hub.partId)
      .uses.some((u) => u.projectId === dest.projectId && u.quantity === 2),
  );
  const state = await dest.state();
  assert.ok(
    state.libraryLinks.some(
      (l) =>
        l.source_item_id === old.itemId && l.source_project_id === f.projectId,
    ),
  );
});
