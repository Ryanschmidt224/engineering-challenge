import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";

async function request(
  f,
  { path = "/library", data, status = 200, headers = {}, owner = f.owner } = {},
) {
  const response = await handleProjectWorkspace(
    new Request("https://example.test/api/project-engine" + path, {
      method: data ? "POST" : "GET",
      headers,
      ...(data ? { body: JSON.stringify(data) } : {}),
    }),
    f.env,
    owner,
  );
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
const draft = (name) => ({
  operationId: crypto.randomUUID(),
  expectedRevision: null,
  details: { name, short_name: "Support" },
});

test("standalone creation is isolated, durable and retryable after another save", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const data = draft("Left support");
  const first = await request(f, { data });
  const second = await request(f, { data: draft("Right support") });
  assert.equal(first.projectId, second.projectId);
  assert.notEqual(first.itemId, second.itemId);
  assert.deepEqual(await request(f, { data }), first);
  await request(f, {
    data: { ...data, details: { name: "Changed" } },
    status: 409,
  });
  const { projects, items } = await request(f);
  assert.equal(items.length, 3);
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, f.projectId);
  assert.deepEqual(
    (await request(f, { path: "/projects" })).projects.map((p) => p.id),
    [f.projectId],
  );
  const match = items.find((i) => i.itemId === first.itemId);
  assert.ok(match.standalone);
  assert.equal(match.occurrenceId, first.occurrenceId);
  assert.deepEqual(match.uses, []);
  assert.deepEqual(
    (await request(f, { owner: { id: "different-owner" } })).items,
    [],
  );
  const state = await request(f, {
    path: "/projects/" + first.projectId + "/state",
  });
  assert.ok(state.librarySpace);
  assert.equal(state.items.length, 2);
  const repeated = draft("  left   SUPPORT ");
  await request(f, { data: repeated, status: 409 });
  await request(f, { data: { ...repeated, confirmDuplicateName: true } });
  const stored = (await request(f)).items;
  assert.equal(stored.length, 4);
  assert.equal(new Set(stored.map((i) => i.part_number)).size, 4);
});

test("where used follows individual placements and detects a library change outside the loaded project", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const prior = (await f.call("/state")).result;
  const headers = {
    "x-loaded-project-revision": prior.project.revision,
    "x-loaded-library-revision": prior.libraryRevision,
  };
  const path = "/projects/" + f.projectId + "/state";
  assert.deepEqual(await request(f, { path, headers }), { unchanged: true });
  const part = await request(f, { data: draft("Adapter") });
  const changed = await request(f, { path, headers });
  assert.notEqual(changed.libraryRevision, prior.libraryRevision);
  assert.equal(changed.libraryItems.length, 2);
  const use = async (quantity) => {
    const { status, result } = await f.call("/library-items", "POST", {
      sourceProjectId: part.projectId,
      sourceItemId: part.itemId,
      sourceOccurrenceId: part.occurrenceId,
      build: { quantity, unit: "pcs" },
    });
    assert.equal(status, 200, JSON.stringify(result));
    return result;
  };
  const one = await use(2),
    two = await use(4);
  assert.equal(one.itemId, two.itemId);
  const find = async () =>
    (await request(f)).items.find((i) => i.itemId === part.itemId);
  const item = await find();
  assert.equal(item.uses.length, 2);
  assert.deepEqual(item.uses.map((u) => u.quantity).sort(), [2, 4]);
  for (const { occurrenceId } of [one, two]) {
    const response = await f.call(
      "/occurrences/" + occurrenceId + "/archive",
      "POST",
      {},
    );
    assert.equal(response.status, 200, JSON.stringify(response.result));
  }
  assert.deepEqual((await find()).uses, []);
  assert.equal((await find()).archived, false);
  assert.equal((await use(3)).itemId, one.itemId);
});

test("Part sidebar uses the same directory identities and omits engineering payloads", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  await request(f, { data: draft("Part sidebar example") });
  const list = await request(f);
  const path = "/library?navigation=1";
  const sidebar = await request(f, { path });
  assert.deepEqual(
    sidebar.items.map((p) => p.partId),
    list.items.map((p) => p.partId),
  );
  assert.deepEqual(
    sidebar.projects.map((p) => p.id),
    list.projects.map((p) => p.id),
  );
  assert.deepEqual(sidebar.visibility, list.visibility);
  for (const item of sidebar.items) {
    assert.ok(item.name && item.part_number);
    assert.ok(
      !["uses", "stock", "components", "release", "fields", "coverFileId"].some(
        (key) => key in item,
      ),
    );
  }
  const outsider = await request(f, { path, owner: { id: "other-owner" } });
  assert.deepEqual(outsider.projects, []);
  assert.deepEqual(outsider.items, []);
});
