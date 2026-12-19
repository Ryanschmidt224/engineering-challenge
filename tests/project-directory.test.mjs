import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";

const base = engineOrigin + "/api/project-engine/projects";
const list = async (f, owner = f.owner) => {
  const response = await handleProjectWorkspace(
    new Request(base),
    f.env,
    owner,
  );
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()).projects;
};

test("project directory counts nested pieces and ready uploads only within each owner's active projects", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const first = (await list(f))[0];
  assert.equal(first.created_at, first.modified_at);
  assert.equal(first.part_qty, 0);
  assert.equal(first.category, "");
  const root = await f.add("Frame", { assembly: true, quantity: 3 });
  const child = await f.add("Slide", {
    assembly: true,
    parent: root.occurrenceId,
    quantity: 2,
  });
  const pin = await f.add("Pin", { parent: child.occurrenceId, quantity: 4 });
  ok(
    await f.call("/items/" + pin.itemId + "/placements", "POST", {
      build: { quantity: 3 },
    }),
  );
  await f.add("Plate", { quantity: 2 });
  await f.add("Wrench", { is_tool: true });
  await f.add("Setup", { kind: "document" });
  await f.add("Control", { kind: "code" });
  ok(
    await f.call("/items", "POST", {
      details: { name: "Cable" },
      build: { quantity: 8, unit: "m" },
    }),
  );
  await upload(f, "data.bin", new Uint8Array(130), "support");
  ok(
    await f.call("/files/prepare", "POST", {
      name: "incomplete.bin",
      content_type: "application/octet-stream",
    }),
  );
  const other = { id: "someone-else" };
  await destination(f, other);
  const rows = await list(f);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.id, f.projectId);
  assert.equal(row.part_qty, 29);
  assert.equal(row.unique_parts, 2);
  assert.equal(row.size_bytes, 130);
  assert.ok(row.modified_at > row.created_at);
  const [foreign] = await list(f, other);
  assert.equal(foreign.part_qty, 0);
  assert.equal(foreign.size_bytes, 0);
  ok(await f.call("/occurrences/" + root.occurrenceId + "/archive", "POST"));
  assert.equal((await list(f))[0].part_qty, 5);
});

test("category changes retain overview fields, reject stale or invalid saves, and survive project copy", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const stale = f.revision();
  ok(
    await f.call("/overview", "PATCH", {
      action: "summary",
      description: "Keep this text",
      shortSummary: "Test project",
      tags: [],
    }),
  );
  assert.equal((await f.call("", "PATCH", { category: "Other" })).status, 400);
  assert.equal(
    (
      await f.call(
        "",
        "PATCH",
        { category: "Major Projects" },
        { revision: stale },
      )
    ).status,
    409,
  );
  ok(await f.call("", "PATCH", { category: "Major Projects" }));
  ok(await f.call("", "PATCH", { name: "Renamed" }));
  ok(
    await f.call("/overview", "PATCH", {
      action: "cad-note",
      cadNote: "A note",
    }),
  );
  const [updated] = await list(f);
  assert.equal(updated.category, "Major Projects");
  assert.equal(updated.description, "Keep this text");
  const backup = await handleProjectWorkspace(
    new Request(base + "/" + f.projectId + "/export"),
    f.env,
    f.owner,
  );
  const id = crypto.randomUUID();
  const copy = await handleProjectWorkspace(
    new Request(base + "/" + id + "/import-copy?name=Copy", {
      method: "POST",
      headers: {
        origin: engineOrigin,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": "new",
      },
      body: await backup.text(),
    }),
    f.env,
    f.owner,
  );
  assert.equal(copy.status, 200, await copy.clone().text());
  ok(await f.call("", "PATCH", { category: "" }));
  const restored = await list(f);
  assert.equal(restored.find((p) => p.id === id).category, "Major Projects");
  assert.equal(restored.find((p) => p.id === f.projectId).category, "");
});
