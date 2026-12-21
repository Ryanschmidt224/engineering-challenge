import assert from "node:assert/strict";
import test from "node:test";
import { libraryDirectory } from "../functions/api/item-library.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { workshopSchema } from "../functions/api/workshop-schema.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const list = async () => {
    const response = await handleProjectWorkspace(
      new Request(engineOrigin + "/api/project-engine/library"),
      f.env,
      f.owner,
    );
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };
  return { ...f, list };
}

test("Parts covers follow the active gallery of the original, then its legacy picture", async (t) => {
  const f = await fixture(t);
  const { itemId, occurrenceId } = await f.add("Plate");
  const image = async (name) =>
    (
      await upload(
        f,
        name,
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        "support",
        {
          contentType: "image/png",
        },
      )
    ).fileId;
  const picture = await image("picture.png"),
    first = await image("front.png"),
    last = await image("back.png");
  const cover = async () =>
    (await f.list()).find((item) => item.itemId === itemId)?.coverFileId;
  assert.equal(await cover(), undefined);
  const legacy = ok(
    await f.call("/media", "POST", {
      itemId,
      role: "picture",
      fileId: picture,
    }),
  );
  assert.equal(await cover(), picture);
  const {
    mediaIds: [a, b],
  } = ok(await f.call("/media", "POST", { itemId, fileIds: [first, last] }));
  assert.equal(await cover(), first);
  const other = await destination(f);
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: itemId,
      sourceOccurrenceId: occurrenceId,
    }),
  );
  const [original] = await f.list();
  assert.equal(original.uses.length, 2);
  assert.equal(original.projectId, f.projectId);
  const workspace = await libraryDirectory(f.db, f.owner.id, f.projectId);
  assert.equal(Object.hasOwn(workspace.items[0], "coverFileId"), false);
  assert.deepEqual((await libraryDirectory(f.db, "other-owner")).items, []);
  ok(
    await f.call("/media/reorder", "POST", {
      itemId,
      ids: [b, a, legacy.mediaIds[0]],
    }),
  );
  assert.equal(await cover(), last);
  ok(await f.call("/media/" + b + "/remove", "POST"));
  assert.equal(await cover(), first);
  ok(await f.call("/media/" + a + "/remove", "POST"));
  assert.equal(await cover(), picture);
  ok(await f.call("/media/" + legacy.mediaIds[0] + "/remove", "POST"));
  assert.equal(await cover(), undefined);
});

test("Workshop covers prefer a stored product photo and a copied part keeps its own file", async (t) => {
  const f = await fixture(t);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('pins','Pins');
    INSERT INTO workshop_products(id,family_id,name) VALUES ('pin','pins','10 mm pin');
    INSERT INTO workshop_attachments(id,product_id,title,kind,url)
      VALUES ('external','pin','External','photo','https://example.test/remote.jpg');
    INSERT INTO workshop_attachments(id,product_id,title,kind,r2_key,media_type,size,archived) VALUES
      ('old','pin','Old','photo','private/old','image/png',3,1),
      ('photo-b','pin','Side','photo','private/side','image/png',3,0),
      ('photo-a','pin','Top','photo','private/top','image/png',3,0);`);
  const [catalog] = await f.list();
  assert.equal(catalog.coverAttachmentId, "photo-a");
  assert.doesNotMatch(JSON.stringify(catalog), /private|remote.jpg/);
  for (const file of ["side", "top"]) {
    await f.env.PHOTOS.put("private/" + file, new Uint8Array([1, 2, 3]), {
      httpMetadata: { contentType: "image/png" },
    });
  }
  const { itemId } = ok(
    await f.call("/workshop-items", "POST", {
      selection: {
        familyId: "pins",
        productId: "pin",
        expectedFamilyRevision: 1,
        expectedProductRevision: 1,
      },
    }),
  );
  const expected = ok(await f.call("/state")).files.find(
    (file) => file.name === "Top",
  );
  const [copy] = await f.list();
  assert.equal(copy.itemId, itemId);
  assert.equal(copy.coverFileId, expected.id);
  f.db.sqlite.exec(
    "UPDATE workshop_attachments SET archived=1 WHERE id='photo-a'",
  );
  const [external] = (await libraryDirectory(f.db, "other-owner")).items;
  assert.equal(external.coverAttachmentId, "photo-b");
  assert.equal(Object.hasOwn(external, "coverFileId"), false);
  assert.equal((await f.list())[0].coverFileId, copy.coverFileId);
  f.db.sqlite.exec("UPDATE engine_media SET active=0");
  assert.equal((await f.list())[0].coverFileId, expected.id);
  f.db.sqlite.exec(
    "UPDATE workshop_attachments SET archived=1 WHERE id='photo-b'",
  );
  assert.equal(
    (await libraryDirectory(f.db, "other-owner")).items[0].coverAttachmentId,
    undefined,
  );
});

test("native originals carry the current project revision and manufacturer defaults without needing Workshop", async (t) => {
  const f = await fixture(t);
  const part = await f.add("Dowel", {
    fields: { manufacturer: "Native supplier", mpn: "OEM-1" },
  });
  const tool = await f.add("Caliper", { is_tool: true });
  const assembly = await f.add("Unit", { assembly: true });
  const file = await f.add("Notes", { kind: "document" });
  const items = await f.list();
  const row = (source) => items.find((item) => item.itemId === source.itemId);
  assert.equal(row(part).manufacturer, "Native supplier");
  assert.equal(row(part).mpn, "OEM-1");
  for (const item of [part, tool]) {
    assert.equal(row(item).membershipRevision, f.revision());
    assert.equal(row(item).workshopListed, false);
  }
  for (const item of [assembly, file])
    assert.equal("membershipRevision" in row(item), false);
  ok(await f.call("/occurrences/" + part.occurrenceId + "/archive", "POST"));
  const after = await f.list();
  assert.equal(
    after.find((item) => item.itemId === part.itemId).membershipRevision,
    undefined,
  );
  assert.equal(
    after.find((item) => item.itemId === tool.itemId).membershipRevision,
    f.revision(),
  );
});

test("old Workshop tables remain readable without migrating on a directory request", async (t) => {
  const f = await fixture(t);
  for (const sql of workshopSchema) f.db.sqlite.exec(sql);
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('pins','Pins');
    INSERT INTO workshop_products(id,family_id,name) VALUES ('pin','pins','10 mm pin');
    PRAGMA query_only=ON;`);
  const [row] = await f.list();
  assert.equal(row.membershipRevision, "pin:1");
  assert.equal(row.workshopListed, true);
});

test("linked products stay on the native item when unlisted without leaking private placements", async (t) => {
  const f = await fixture(t);
  await initializeWorkshop(f.db);
  const part = await f.add("Custom locator");
  const other = await destination(f);
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: part.itemId,
      sourceOccurrenceId: part.occurrenceId,
      build: { quantity: 4 },
    }),
  );
  f.db.sqlite.exec(`
    INSERT INTO workshop_families(id,name) VALUES ('pins','Pins');
    INSERT INTO workshop_products(id,family_id,name,listed) VALUES ('legacy','pins','Other product',0);`);
  f.db.sqlite
    .prepare(
      `INSERT INTO workshop_products
    (id,family_id,name,manufacturer,mpn,library_project_id,library_item_id,listed,revision)
    VALUES ('pin','pins','10 mm pin','Supplier','P10',?,?,0,4)`,
    )
    .run(f.projectId, part.itemId);
  const familyOnly = ok(
    await f.call("/workshop-items", "POST", {
      selection: {
        familyId: "pins",
        productId: null,
        expectedFamilyRevision: 1,
      },
      name: "Unspecified pin",
    }),
  );
  const items = await f.list();
  assert.equal(items.length, 3);
  const linked = items.find((row) => row.itemId === part.itemId);
  assert.equal(linked.productId, "pin");
  assert.equal(linked.familyId, "pins");
  assert.equal(linked.membershipRevision, "pin:4");
  assert.equal(linked.workshopListed, false);
  assert.equal(linked.name, "Custom locator");
  assert.equal(linked.part_number, "MX100");
  assert.equal(linked.mpn, "P10");
  assert.equal(linked.uses.length, 2);
  assert.equal(
    items.find((row) => row.itemId === familyOnly.itemId).membershipRevision,
    undefined,
  );
  const legacy = items.find((row) => row.productId === "legacy");
  assert.equal(legacy.projectId, null);
  assert.equal(legacy.membershipRevision, "legacy:1");
  assert.equal(legacy.workshopListed, false);
  const elsewhere = await libraryDirectory(f.db, "other-owner");
  assert.equal(elsewhere.items.length, 2);
  assert.ok(
    elsewhere.items.every(
      (item) => item.projectId === null && !item.uses.length,
    ),
  );
  assert.equal(
    elsewhere.items.find((row) => row.productId === "pin").membershipRevision,
    undefined,
  );
  for (const key of [
    f.projectId,
    part.itemId,
    "Custom locator",
    "library_project_id",
    "library_item_id",
    "hasSource",
  ])
    assert.equal(JSON.stringify(elsewhere).includes(key), false);
  f.db.sqlite.exec(
    "UPDATE workshop_products SET listed=1,revision=5 WHERE id='pin'",
  );
  const listed = (await f.list()).find((row) => row.itemId === part.itemId);
  assert.equal(listed.membershipRevision, "pin:5");
  assert.equal(listed.workshopListed, true);
  f.db.sqlite.exec("UPDATE workshop_families SET archived=1 WHERE id='pins'");
  const archived = await f.list();
  assert.equal(archived.length, 2);
  assert.ok(archived.every((item) => !item.membershipRevision));
});

test("All items lists every active Workshop product without initializing absent ledgers or writing on read", async (t) => {
  const f = await fixture(t);
  const { sqlite } = f.db;
  sqlite.exec("PRAGMA query_only=ON");
  assert.deepEqual(await f.list(), []);
  assert.equal(
    sqlite
      .prepare(
        "SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'workshop_%' OR name LIKE 'inventory_%'",
      )
      .get().n,
    0,
  );
  sqlite.exec("PRAGMA query_only=OFF");
  await initializeWorkshop(f.db);
  sqlite.exec(`
  INSERT INTO workshop_families(id,name,kind,archived) VALUES
    ('fixture','Jigs','tool',0),('old','Retired','part',1),('material','Sheet','material',0);
  INSERT INTO workshop_products(id,family_id,name,manufacturer,mpn,archived) VALUES
    ('tool-a','fixture','Jig','Supplier','A1',0),
    ('tool-b','fixture','Jig','Supplier','A1',0),
    ('archived','fixture','Retired jig','','',1),
    ('former','old','Old stock','','',0);
  WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<206)
    INSERT INTO workshop_products(id,family_id,name,notes)
    SELECT 'sheet-'||x,'material','Sheet '||x,'Catalog notes are private' FROM n;
  UPDATE website_settings SET value=json_set(value,'$.showInventory',json('false'));
  PRAGMA query_only=ON;`);
  const items = await f.list();
  assert.equal(items.length, 208);
  const tools = items.filter((row) => row.is_tool);
  assert.deepEqual(tools.map((row) => row.productId).sort(), [
    "tool-a",
    "tool-b",
  ]);
  assert.ok(
    tools.every(
      (row) =>
        row.projectId === null &&
        row.itemId === row.productId &&
        row.mpn === "A1" &&
        row.manufacturer === "Supplier" &&
        row.workshopListed === true &&
        row.membershipRevision === row.productId + ":1" &&
        !row.numberConflict &&
        row.uses.length === 0,
    ),
  );
  const sheet = items.find((row) => row.productId === "sheet-206");
  assert.equal(sheet.part_number, "—");
  assert.equal(sheet.familyKind, "material");
  assert.equal(sheet.familyName, "Sheet");
  assert.doesNotMatch(
    JSON.stringify(items),
    /Catalog notes|field_values|supplier_links|lookup_provenance|attachments/,
  );
  assert.equal(
    (await libraryDirectory(f.db, f.owner.id, f.projectId)).items.length,
    0,
  );
});

test("first project use assigns a unique number and repeated placements share the numbered row, not the current Workshop revision", async (t) => {
  const f = await fixture(t);
  await initializeWorkshop(f.db);
  f.db.sqlite.exec(`
  INSERT INTO workshop_families(id,name,revision) VALUES ('pins','Locators',2);
  INSERT INTO workshop_products(id,family_id,name,mpn,revision) VALUES ('pin','pins','Dowel','MX100',3);`);
  const existing = await f.add("Other part");
  const before = await f.list();
  const product = before.find((row) => row.productId === "pin");
  const real = before.find((row) => row.itemId === existing.itemId);
  assert.equal(real.part_number, "MX100");
  assert.equal(real.numberConflict, false);
  const {
    familyId,
    productId,
    expectedFamilyRevision,
    expectedProductRevision,
  } = product;
  const selection = {
    familyId,
    productId,
    expectedFamilyRevision,
    expectedProductRevision,
  };
  const saved = ok(
    await f.call("/workshop-items", "POST", {
      selection,
      build: { quantity: 3 },
    }),
  );
  const other = await destination(f);
  const linked = ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: saved.itemId,
      sourceOccurrenceId: saved.occurrenceId,
      build: { quantity: 6 },
    }),
  );
  f.db.sqlite.exec(
    "UPDATE workshop_products SET name='New catalog name',mpn='New reference',revision=4 WHERE id='pin'",
  );
  const list = await f.list();
  const rows = list.filter((row) => row.productId === productId);
  assert.equal(rows.length, 1);
  const [item] = rows;
  assert.equal(item.itemId, saved.itemId);
  assert.equal(item.part_number, "MX101");
  assert.equal(item.name, "Dowel");
  assert.equal(item.productName, "New catalog name");
  assert.equal(item.mpn, "New reference");
  assert.equal(item.expectedProductRevision, 4);
  assert.equal(item.membershipRevision, "pin:4");
  assert.equal(item.workshopListed, true);
  assert.equal(item.revision_level, 1);
  assert.deepEqual(item.uses.map((use) => use.quantity).sort(), [3, 6]);
  assert.ok(item.uses.some((use) => use.occurrenceId === linked.occurrenceId));
  const state = await other.state();
  assert.equal(state.selections[0].snapshot.product.mpn, "MX100");
  assert.equal(
    state.libraryItems.some((r) => r.productId),
    false,
  );
  const elsewhere = await libraryDirectory(f.db, "other-owner");
  assert.equal(elsewhere.items.length, 1);
  assert.equal(elsewhere.items[0].projectId, null);
  assert.deepEqual(elsewhere.items[0].uses, []);
  assert.equal(
    (await f.call("/workshop-items", "POST", { selection })).status,
    409,
  );
  const second = ok(
    await f.call("/workshop-items", "POST", {
      selection: { ...selection, expectedProductRevision: 4 },
      name: "Different engineering requirement",
    }),
  );
  const final = (await f.list()).filter((r) => r.productId === productId);
  assert.deepEqual(
    final.map((r) => r.itemId).sort(),
    [saved.itemId, second.itemId].sort(),
  );
  assert.equal(new Set(final.map((r) => r.part_number)).size, 2);
  f.db.sqlite.exec(
    "UPDATE workshop_products SET listed=0,revision=5 WHERE id='pin'",
  );
  const unlisted = (await f.list()).filter((row) => row.productId === "pin");
  assert.equal(unlisted.length, 2);
  assert.ok(
    unlisted.every(
      (row) =>
        row.membershipRevision === "pin:5" && row.workshopListed === false,
    ),
  );
  f.db.sqlite.exec("UPDATE workshop_products SET archived=1 WHERE id='pin'");
  const retained = await f.list();
  assert.ok(
    retained.some((row) => row.itemId === saved.itemId && row.name === "Dowel"),
  );
  assert.equal(
    retained.some((row) => row.productId),
    false,
  );
  assert.equal(
    retained.find((row) => row.itemId === saved.itemId).membershipRevision,
    undefined,
  );
});
