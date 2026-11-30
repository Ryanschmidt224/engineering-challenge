import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { validateManifest } from "../functions/api/project-backup.js";
test("unused instruction deletion is scoped, confirmed, revision guarded and replayable", async () => {
  const f = await fixture();
  try {
    const made = await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Unused",
      body: "Short note",
    });
    const id = made.result.stepId,
      path = "/steps/" + id;
    assert.equal((await f.call(path + "/delete-preview")).result.allowed, true);
    assert.equal(
      (
        await f.call(
          path + "/delete-preview",
          "GET",
          {},
          { owner: { id: "other-owner" } },
        )
      ).status,
      404,
    );
    assert.equal(
      (await f.call(path + "/delete", "POST", { title: "Wrong" })).status,
      400,
    );
    const old = f.revision();
    await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Keep",
      body: "Keep",
    });
    assert.equal(
      (
        await f.call(
          path + "/delete",
          "POST",
          { title: "Unused" },
          { revision: old },
        )
      ).status,
      409,
    );
    const options = {
      operationId: crypto.randomUUID(),
      revision: f.revision(),
    };
    const deleted = await f.call(
      path + "/delete",
      "POST",
      { title: "Unused" },
      options,
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.result.deleted, true);
    assert.deepEqual(
      (await f.call(path + "/delete", "POST", { title: "Unused" }, options))
        .result,
      deleted.result,
    );
    const state = (await f.call("/state")).result;
    assert.deepEqual(
      state.steps.map((s) => s.title),
      ["Keep"],
    );
    assert.equal(
      (await f.db.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
    const response = await handleProjectWorkspace(
      new Request(
        "https://preview.example.test/api/project-engine/projects/" +
          f.projectId +
          "/export",
      ),
      f.env,
      f.owner,
    );
    assert.equal(response.status, 200);
    const archive = await response.text();
    const manifest = JSON.parse(archive.split("\n")[0]).manifest;
    validateManifest(manifest, f.projectId);
    assert.deepEqual(
      manifest.tables.steps.map((row) => row.title),
      ["Keep"],
    );
    const copyId = crypto.randomUUID();
    const restored = await handleProjectWorkspace(
      new Request(
        "https://preview.example.test/api/project-engine/projects/" +
          copyId +
          "/import-copy?name=After%20delete",
        {
          method: "POST",
          headers: {
            "x-operation-id": crypto.randomUUID(),
            "x-project-revision": "new",
          },
          body: archive,
        },
      ),
      f.env,
      f.owner,
    );
    assert.equal(restored.status, 200, await restored.clone().text());
    const copy = await handleProjectWorkspace(
      new Request(
        "https://preview.example.test/api/project-engine/projects/" +
          copyId +
          "/state",
      ),
      f.env,
      f.owner,
    );
    assert.deepEqual(
      (await copy.json()).steps.map((row) => row.title),
      ["Keep"],
    );
  } finally {
    f.db.close();
  }
});
test("records and saved revisions block instruction deletion without changing history", async () => {
  const f = await fixture();
  try {
    const make = async (title) =>
      (
        await f.call("/items/" + f.itemId + "/steps", "POST", {
          title,
          body: "Note",
        })
      ).result.stepId;
    const recorded = await make("Recorded");
    await f.call("/items/" + f.itemId + "/records", "POST", {
      stepId: recorded,
      record: { type: "note", fields: { text: "Evidence" } },
    });
    assert.equal(
      (await f.call("/steps/" + recorded + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/steps/" + recorded + "/delete", "POST", {
          title: "Recorded",
        })
      ).status,
      409,
    );
    const saved = await make("Saved");
    await f.call("/steps/" + saved + "/revisions", "POST", {});
    const before = (
      await f.db
        .prepare("SELECT * FROM engine_snapshot_values ORDER BY id")
        .all()
    ).results;
    assert.equal(
      (await f.call("/steps/" + saved + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (await f.call("/steps/" + saved + "/delete", "POST", { title: "Saved" }))
        .status,
      409,
    );
    assert.deepEqual(
      (
        await f.db
          .prepare("SELECT * FROM engine_snapshot_values ORDER BY id")
          .all()
      ).results,
      before,
    );
  } finally {
    f.db.close();
  }
});
