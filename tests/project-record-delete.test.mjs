import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
test("an unreferenced legacy entry can be deleted but children and development-source links block it", async () => {
  const f = await fixture();
  try {
    const config = await f.db
      .prepare(
        "SELECT id FROM engine_configurations WHERE project_id=? AND item_id=? LIMIT 1",
      )
      .bind(f.projectId, f.itemId)
      .first();
    const create = async (title, fields = {}, parent = null) => {
      const id = crypto.randomUUID(),
        now = new Date().toISOString();
      await f.db
        .prepare(
          "INSERT INTO engine_records(id,project_id,item_id,configuration_id,type,title,fields,parent_record_id,created_at,updated_at) VALUES(?,?,?,?,'note',?,?,?,?,?)",
        )
        .bind(
          id,
          f.projectId,
          f.itemId,
          config.id,
          title,
          JSON.stringify(fields),
          parent,
          now,
          now,
        )
        .run();
      return id;
    };
    const parent = await create("Legacy entry", { text: "Old note" }),
      child = await create("Nested entry", { text: "Child" }, parent);
    assert.equal(
      (await f.call("/records/" + parent + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/records/" + parent + "/delete", "POST", {
          title: "Legacy entry",
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await f.call("/records/" + child + "/delete", "POST", {
          title: "Nested entry",
        })
      ).status,
      200,
    );
    assert.equal(
      (await f.call("/records/" + parent + "/delete-preview")).result.allowed,
      true,
    );
    assert.equal(
      (
        await f.call("/records/" + parent + "/delete", "POST", {
          title: "Legacy entry",
        })
      ).status,
      200,
    );
    const source = await create("Legacy log", { category: "development" });
    await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Promoted method",
      body: "Keep source",
      sourceLogId: source,
    });
    assert.equal(
      (await f.call("/records/" + source + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/records/" + source + "/delete", "POST", {
          title: "Legacy log",
        })
      ).status,
      409,
    );
    assert.equal(
      (await f.db.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
  } finally {
    f.db.close();
  }
});
test("normal recorded evidence is retained when history uses it", async () => {
  const f = await fixture();
  try {
    const made = await f.call("/items/" + f.itemId + "/records", "POST", {
      record: {
        type: "note",
        title: "Saved evidence",
        fields: { text: "Keep" },
      },
    });
    const id = made.result.recordId;
    assert.equal(
      (await f.call("/records/" + id + "/delete-preview")).result.allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/records/" + id + "/delete", "POST", {
          title: "Saved evidence",
        })
      ).status,
      409,
    );
    assert.equal((await f.call("/state")).result.records.length, 1);
  } finally {
    f.db.close();
  }
});
