import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import {
  catalogDeletePreview,
  deleteUnusedCatalogItem,
} from "../functions/api/catalog-unused-delete.js";
test("catalog deletion refuses children, attachments and project references and allows an unused leaf", async () => {
  const f = await fixture();
  try {
    await initializeWorkshop(f.db);
    await f.db
      .prepare(
        "INSERT INTO workshop_categories(id,name) VALUES('delete-category','Unused')",
      )
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "category", "delete-category")).allowed,
      true,
    );
    await assert.rejects(
      deleteUnusedCatalogItem(f.db, "category", {
        id: "delete-category",
        expectedRevision: 1,
      }),
      /Confirm/,
    );
    await assert.rejects(
      deleteUnusedCatalogItem(f.db, "category", {
        id: "delete-category",
        expectedRevision: 2,
        confirmed: true,
      }),
      /changed/,
    );
    await f.db
      .prepare(
        "INSERT INTO workshop_families(id,category_id,name) VALUES('delete-family','delete-category','Unused template')",
      )
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "category", "delete-category")).allowed,
      false,
    );
    await f.db
      .prepare(
        "INSERT INTO workshop_products(id,family_id,name) VALUES('delete-product','delete-family','Unused product')",
      )
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "family", "delete-family")).allowed,
      false,
    );
    assert.equal(
      (await catalogDeletePreview(f.db, "product", "delete-product")).allowed,
      true,
    );
    await f.db
      .prepare(
        "INSERT INTO engine_selections(id,project_id,family_id,product_id,family_revision,product_revision,snapshot,requirements) VALUES(?,?,?,?,1,1,'{}','{}')",
      )
      .bind(f.itemId, f.projectId, "delete-family", "delete-product")
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "product", "delete-product")).allowed,
      false,
    );
    await assert.rejects(
      deleteUnusedCatalogItem(f.db, "product", {
        id: "delete-product",
        expectedRevision: 1,
        confirmed: true,
      }),
      /other items/,
    );
    await f.db
      .prepare("DELETE FROM engine_selections WHERE project_id=? AND id=?")
      .bind(f.projectId, f.itemId)
      .run();
    assert.deepEqual(
      await deleteUnusedCatalogItem(f.db, "product", {
        id: "delete-product",
        expectedRevision: 1,
        confirmed: true,
      }),
      { deleted: true },
    );
    assert.deepEqual(
      await deleteUnusedCatalogItem(f.db, "product", {
        id: "delete-product",
        expectedRevision: 1,
        confirmed: true,
      }),
      { deleted: true },
    );
    assert.equal(
      (await catalogDeletePreview(f.db, "family", "delete-family")).allowed,
      true,
    );
    await deleteUnusedCatalogItem(f.db, "family", {
      id: "delete-family",
      expectedRevision: 1,
      confirmed: true,
    });
    await deleteUnusedCatalogItem(f.db, "category", {
      id: "delete-category",
      expectedRevision: 1,
      confirmed: true,
    });
    assert.equal(
      (await f.db.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
  } finally {
    f.db.close();
  }
});
test("lesson photos and frozen project evidence block metadata deletion", async () => {
  const f = await fixture();
  try {
    await initializeWorkshop(f.db);
    const id = crypto.randomUUID(),
      photo = crypto.randomUUID(),
      now = new Date().toISOString();
    await f.db
      .prepare(
        "INSERT INTO lessons(id,happened,created_at,updated_at) VALUES(?,?,?,?)",
      )
      .bind(id, "Keep learned facts", now, now)
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "lesson", id)).allowed,
      true,
    );
    await f.db
      .prepare(
        "INSERT INTO lesson_photos(id,bit_id,title,r2_key,media_type,size,sha256,created_at) VALUES(?,?,?,?, 'image/png',1,?,?)",
      )
      .bind(photo, id, "Photo", "lessons/photos/" + photo, "a".repeat(64), now)
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "lesson", id)).allowed,
      false,
    );
    await assert.rejects(
      deleteUnusedCatalogItem(f.db, "lesson", {
        id,
        expectedRevision: 1,
        confirmed: true,
      }),
      /other items/,
    );
    assert.equal(
      (
        await f.db
          .prepare("SELECT count(*) AS n FROM lesson_photos WHERE bit_id=?")
          .bind(id)
          .first()
      ).n,
      1,
    );
    const product = "delete-frozen-product";
    await f.db
      .prepare(
        "INSERT INTO workshop_families(id,name) VALUES('delete-frozen-family','Frozen template')",
      )
      .run();
    await f.db
      .prepare(
        "INSERT INTO workshop_products(id,family_id,name) VALUES(?,'delete-frozen-family','Frozen product')",
      )
      .bind(product)
      .run();
    await f.db
      .prepare(
        "INSERT INTO engine_snapshot_values(id,project_id,kind,fingerprint,snapshot,created_at) VALUES(?,?,'selection',?,?,?)",
      )
      .bind(
        crypto.randomUUID(),
        f.projectId,
        "a".repeat(64),
        JSON.stringify({ product_id: product }),
        now,
      )
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "product", product)).allowed,
      false,
    );
  } finally {
    f.db.close();
  }
});

test("lesson links and old aliases block deletion, including links inside resolution text", async () => {
  const f = await fixture();
  try {
    await initializeWorkshop(f.db);
    const target = crypto.randomUUID(),
      other = crypto.randomUUID(),
      now = new Date().toISOString();
    await f.db
      .prepare(
        "INSERT INTO lessons(id,happened,aliases,created_at,updated_at) VALUES(?,?,?,?,?)",
      )
      .bind(
        target,
        "Renamed lesson",
        JSON.stringify(["Old lesson name"]),
        now,
        now,
      )
      .run();
    await f.db
      .prepare(
        "INSERT INTO lessons(id,happened,resolution,created_at,updated_at) VALUES(?,?,?,?,?)",
      )
      .bind(other, "Other lesson", "See [[Old lesson name]]", now, now)
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "lesson", target)).allowed,
      false,
    );
    await assert.rejects(
      deleteUnusedCatalogItem(f.db, "lesson", {
        id: target,
        expectedRevision: 1,
        confirmed: true,
      }),
      /other items/,
    );
    await f.db
      .prepare(
        "UPDATE lessons SET resolution=NULL,revision=revision+1 WHERE id=?",
      )
      .bind(other)
      .run();
    assert.equal(
      (await catalogDeletePreview(f.db, "lesson", target)).allowed,
      true,
    );
    assert.equal(
      (
        await deleteUnusedCatalogItem(f.db, "lesson", {
          id: target,
          expectedRevision: 1,
          confirmed: true,
        })
      ).deleted,
      true,
    );
  } finally {
    f.db.close();
  }
});
