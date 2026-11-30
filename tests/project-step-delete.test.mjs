import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { TestD1 } from "./helpers/d1.mjs";
import { database } from "../functions/api/site-data-backup.js";
import { finishInstructionDeletion } from "../functions/api/project-instruction-delete-cleanup.js";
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
test("external references and saved revisions block instruction deletion without changing history", async () => {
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
      true,
    );
    await f.call("/items/" + f.itemId + "/records", "POST", {
      record: { type: "note", fields: { text: recorded } },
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

const makeStep = async (f, title, extra = {}) =>
  (
    await f.call("/items/" + f.itemId + "/steps", "POST", {
      title,
      body: "Check",
      ...extra,
    })
  ).result.stepId;
const photo = async (f) =>
  upload(f, "instruction.png", new Uint8Array([1, 2, 3, 4]), "support", {
    contentType: "image/png",
  });
test("an instruction deletes its contained steps, entries, audit events and exclusive photo bytes", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Whole instruction", {
        isGroup: true,
        fileIds: [fileId],
      }),
      child = await makeStep(f, "Contained step", { parentId: root });
    const entry = (
      await f.call("/items/" + f.itemId + "/records", "POST", {
        stepId: child,
        record: {
          type: "note",
          title: "Nested action",
          fields: { text: "Check" },
          fileIds: [fileId],
        },
      })
    ).result.recordId;
    await f.call("/items/" + f.itemId + "/records", "POST", {
      stepId: child,
      parentRecordId: entry,
      record: { type: "note", fields: { text: "Nested note" } },
    });
    const keep = await makeStep(f, "Keep");
    const preview = (await f.call("/steps/" + root + "/delete-preview")).result;
    assert.equal(preview.allowed, true);
    assert.deepEqual(preview.counts, { steps: 2, entries: 2, photos: 1 });
    const deleted = await f.call("/steps/" + root + "/delete", "POST", {
      title: "Whole instruction",
    });
    assert.equal(deleted.status, 200, JSON.stringify(deleted));
    const state = (await f.call("/state")).result;
    assert.deepEqual(
      state.steps.map((s) => s.id),
      [keep],
    );
    assert.equal(state.records.length, 0);
    assert.equal(state.events?.length || 0, 0);
    assert.equal(state.files.length, 0);
    assert.equal(f.env.PHOTOS.objects.size, 0);
    assert.equal(
      (await f.db.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
    const journal = await f.db
      .prepare("SELECT * FROM engine_instruction_deletions WHERE step_id=?")
      .bind(root)
      .first();
    assert.ok(journal.completed_at);
    assert.equal(
      (await f.db.prepare("SELECT COUNT(*) AS n FROM engine_events").first()).n,
      0,
    );
  } finally {
    f.db.close();
  }
});
test("a photo shared outside the instruction blocks the complete deletion and preserves all bytes", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Target", { fileIds: [fileId] });
    await makeStep(f, "Other instruction", { fileIds: [fileId] });
    const before = (await f.call("/state")).result;
    assert.equal(
      (await f.call("/steps/" + root + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (await f.call("/steps/" + root + "/delete", "POST", { title: "Target" }))
        .status,
      409,
    );
    assert.deepEqual((await f.call("/state")).result, before);
    assert.equal(f.env.PHOTOS.objects.size, 1);
  } finally {
    f.db.close();
  }
});
test("saved part evidence protects an instruction with photos without modifying its frozen snapshots", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Saved photo instruction", {
        fileIds: [fileId],
      });
    await f.call("/items/" + f.itemId + "/revisions", "POST", {});
    const before = (
      await f.db
        .prepare("SELECT * FROM engine_snapshot_values ORDER BY id")
        .all()
    ).results;
    assert.equal(
      (await f.call("/steps/" + root + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/steps/" + root + "/delete", "POST", {
          title: "Saved photo instruction",
        })
      ).status,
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
    assert.equal(f.env.PHOTOS.objects.size, 1);
  } finally {
    f.db.close();
  }
});
test("interrupted photo deletion resumes the same receipt and fences both key and JSON adoption", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Retry instruction", { fileIds: [fileId] }),
      keep = await makeStep(f, "Keep");
    const original = (await f.call("/state")).result.files.find(
        (r) => r.id === fileId,
      ),
      remove = f.env.PHOTOS.delete.bind(f.env.PHOTOS);
    let fail = true;
    f.env.PHOTOS.delete = async (key) => {
      if (fail) throw Error("temporary");
      return remove(key);
    };
    const opts = { operationId: crypto.randomUUID(), revision: f.revision() },
      path = "/steps/" + root + "/delete";
    assert.equal(
      (await f.call(path, "POST", { title: "Retry instruction" }, opts)).status,
      503,
    );
    assert.equal(
      (await f.call("/state")).result.steps.some((s) => s.id === root),
      false,
    );
    assert.equal(f.env.PHOTOS.objects.size, 1);
    await assert.rejects(
      f.db
        .prepare("UPDATE engine_steps SET photo_ids=? WHERE id=?")
        .bind(JSON.stringify([fileId]), keep)
        .run(),
      /INSTRUCTION_FILE_DELETED/,
    );
    await assert.rejects(
      f.db
        .prepare(
          "INSERT INTO engine_files(id,project_id,name,content_type,r2_key,state,created_at) VALUES(?,?,?,?,?,'prepared',?)",
        )
        .bind(
          fileId,
          f.projectId,
          "revive.png",
          "image/png",
          original.r2_key,
          new Date().toISOString(),
        )
        .run(),
      /INSTRUCTION_FILE_DELETED/,
    );
    fail = false;
    const done = await f.call(
      path,
      "POST",
      { title: "Retry instruction" },
      opts,
    );
    assert.equal(done.status, 200, JSON.stringify(done));
    assert.equal(f.env.PHOTOS.objects.size, 0);
    assert.deepEqual(
      (await f.call(path, "POST", { title: "Retry instruction" }, opts)).result,
      done.result,
    );
    assert.equal(
      (await f.call(path, "POST", { title: "Different" }, opts)).status,
      409,
    );
  } finally {
    f.db.close();
  }
});
test("new external connections at atomic admission refuse deletion", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Racing instruction", { fileIds: [fileId] }),
      keep = await makeStep(f, "Other");
    const batch = f.db.batch.bind(f.db);
    let inject = true;
    f.db.batch = async (statements) => {
      if (inject) {
        inject = false;
        await f.db
          .prepare("UPDATE engine_steps SET photo_ids=? WHERE id=?")
          .bind(JSON.stringify([fileId]), keep)
          .run();
      }
      return batch(statements);
    };
    assert.equal(
      (
        await f.call("/steps/" + root + "/delete", "POST", {
          title: "Racing instruction",
        })
      ).status,
      409,
    );
    assert.equal(f.env.PHOTOS.objects.size, 1);
    assert.equal((await f.call("/state")).result.steps.length, 2);
  } finally {
    f.db.close();
  }
});

test("whole-site backup reconstruction retains an unfinished instruction deletion and its fences", async () => {
  const f = await fixture(),
    restored = new TestD1();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Recover deletion", { fileIds: [fileId] });
    const remove = f.env.PHOTOS.delete.bind(f.env.PHOTOS);
    f.env.PHOTOS.delete = async () => {
      throw Error("storage unavailable");
    };
    const options = {
      operationId: crypto.randomUUID(),
      revision: f.revision(),
    };
    assert.equal(
      (
        await f.call(
          "/steps/" + root + "/delete",
          "POST",
          { title: "Recover deletion" },
          options,
        )
      ).status,
      503,
    );
    const chunks = [];
    for await (const chunk of database(f.db)) chunks.push(chunk);
    const schema = chunks.find((c) => c.type === "schema").objects;
    restored.sqlite.exec("PRAGMA foreign_keys=OFF");
    for (const entry of schema.filter((e) => e.type === "table"))
      restored.sqlite.exec(entry.sql);
    for (const row of chunks.filter((c) => c.type === "row")) {
      const keys = Object.keys(row.value);
      await restored
        .prepare(
          'INSERT INTO "' +
            row.table +
            '"(' +
            keys.map((k) => '"' + k + '"').join(",") +
            ") VALUES(" +
            keys.map(() => "?").join(",") +
            ")",
        )
        .bind(...keys.map((k) => row.value[k]))
        .run();
    }
    for (const entry of schema.filter((e) => e.type !== "table"))
      restored.sqlite.exec(entry.sql);
    restored.sqlite.exec("PRAGMA foreign_keys=ON");
    assert.equal(
      (await restored.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
    assert.equal(
      (
        await restored
          .prepare("SELECT completed_at FROM engine_instruction_deletions")
          .first()
      ).completed_at,
      null,
    );
    f.env.PHOTOS.delete = remove;
    await finishInstructionDeletion(
      { ...f.env, WORKSHOP_DB: restored },
      f.projectId,
      f.owner.id,
      options.operationId,
    );
    assert.equal(f.env.PHOTOS.objects.size, 0);
    assert.ok(
      (
        await restored
          .prepare("SELECT completed_at FROM engine_instruction_deletions")
          .first()
      ).completed_at,
    );
    assert.equal(
      (await restored.prepare("SELECT COUNT(*) AS n FROM engine_files").first())
        .n,
      0,
    );
  } finally {
    restored.close();
    f.db.close();
  }
});

test("an older project backup can restore a deleted instruction into an independent copy with new file keys", async () => {
  const f = await fixture();
  try {
    const { fileId } = await photo(f),
      root = await makeStep(f, "Backup instruction", { fileIds: [fileId] });
    const base = "https://preview.example.test/api/project-engine/projects/";
    const archive = await (
      await handleProjectWorkspace(
        new Request(base + f.projectId + "/export"),
        f.env,
        f.owner,
      )
    ).text();
    assert.equal(
      (
        await f.call("/steps/" + root + "/delete", "POST", {
          title: "Backup instruction",
        })
      ).status,
      200,
    );
    const copy = crypto.randomUUID(),
      response = await handleProjectWorkspace(
        new Request(base + copy + "/import-copy?name=Recovered%20instruction", {
          method: "POST",
          headers: {
            "x-operation-id": crypto.randomUUID(),
            "x-project-revision": "new",
          },
          body: archive,
        }),
        f.env,
        f.owner,
      );
    assert.equal(response.status, 200, await response.clone().text());
    const restored = await (
      await handleProjectWorkspace(
        new Request(base + copy + "/state"),
        f.env,
        f.owner,
      )
    ).json();
    assert.equal(restored.steps[0].title, "Backup instruction");
    assert.notEqual(
      restored.files[0].r2_key,
      JSON.parse(
        (
          await f.db
            .prepare("SELECT files FROM engine_instruction_deletions")
            .first()
        ).files,
      )[0].key,
    );
    assert.equal(
      (
        await handleProjectWorkspace(
          new Request(base + copy + "/files/" + fileId),
          f.env,
          f.owner,
        )
      ).status,
      200,
    );
  } finally {
    f.db.close();
  }
});
