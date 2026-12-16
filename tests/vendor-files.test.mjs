import { test } from "node:test";
import assert from "node:assert/strict";
import { TestD1 } from "./helpers/d1.mjs";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import {
  drawingCatalog,
  selectDrawings,
  downloadDrawing,
} from "../functions/api/vendor-files.js";

const pdf = (label) => "%PDF-1.7\r\n% " + label + "\n%%EOF\r\n";
const uuid = () => crypto.randomUUID();
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const orderId = uuid();
  async function attach(label, itemId = f.itemId) {
    const { fileId } = await upload(
      f,
      "Plate (ø 3).pdf",
      pdf(label),
      "support",
      { contentType: "application/pdf" },
    );
    const { status, result } = await f.call("/media", "POST", {
      role: "drawing",
      itemId,
      fileId,
    });
    assert.equal(status, 200, JSON.stringify(result));
    const { r2_key: key } = await f.db
      .prepare("SELECT r2_key FROM engine_files WHERE id=?")
      .bind(fileId)
      .first();
    return { projectId: f.projectId, fileId, mediaId: result.mediaIds[0], key };
  }
  return {
    ...f,
    attach,
    orderId,
    catalog: () => drawingCatalog(f.env, f.owner.id),
    issue: (files) => selectDrawings(f.env, f.owner.id, orderId, files),
  };
}

test("an inventory-only account can issue a PO without initializing project storage", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  const env = { WORKSHOP_DB: db };
  assert.deepEqual(await drawingCatalog(env, "owner"), []);
  assert.deepEqual(await selectDrawings(env, "owner", uuid()), []);
  assert.equal(
    (await db.prepare("SELECT COUNT(*) n FROM sqlite_master").first()).n,
    0,
  );
});

test("catalog and selection require active drawings and active placements within the signed-in owner's projects", async (t) => {
  const f = await setup(t);
  const project = await f.attach("Project", null);
  const part = await f.attach("Bracket");
  const other = await upload(
    f,
    "other.pdf",
    pdf("Other attachment"),
    "support",
  );
  const catalog = await f.catalog();
  assert.equal(catalog.length, 2);
  assert.match(
    catalog.find((d) => d.fileId === project.fileId).source,
    /^P1001 — Bracket build$/,
  );
  const partEntry = catalog.find((d) => d.fileId === part.fileId);
  assert.match(partEntry.source, /Bracket build .* NR100 - Bracket/);
  assert.deepEqual(Object.keys(partEntry).sort(), [
    "createdAt",
    "fileId",
    "name",
    "projectId",
    "source",
  ]);
  assert.deepEqual(await drawingCatalog(f.env, "someone-else"), []);
  await assert.rejects(
    selectDrawings(f.env, "someone-else", f.orderId, [project]),
    { status: 404 },
  );
  for (const selection of [
    [{ ...project, projectId: uuid() }],
    [project, { ...part, fileId: other.fileId }],
  ]) {
    await assert.rejects(f.issue(selection), { status: 404 });
  }
  for (const selection of [
    [project, project],
    [null],
    {},
    Array(21).fill(project),
  ]) {
    await assert.rejects(f.issue(selection), { status: 400 });
  }
  assert.equal(
    (await f.env.PHOTOS.list({ prefix: "vendor-orders/" })).objects.length,
    0,
  );
  const first = (await f.call("/state")).result.occurrences[0];
  const second = await f.call("/items/" + f.itemId + "/placements", "POST", {});
  assert.equal(second.status, 200);
  const archive = async (id) =>
    assert.equal(
      (await f.call("/occurrences/" + id + "/archive", "POST", {})).status,
      200,
    );
  await archive(first.id);
  assert.equal((await f.catalog()).length, 2);
  await archive(second.result.occurrenceId);
  assert.deepEqual(
    (await f.catalog()).map((d) => d.fileId),
    [project.fileId],
  );
  await assert.rejects(f.issue([part]), { status: 404 });
});

test("released drawings are immutable, order-scoped, and downloadable after unpublishing and deleting the source project", async (t) => {
  const f = await setup(t);
  const source = await f.attach("A");
  const first = await f.issue([
    { ...source, key: "wrong", name: "changed.pdf", size: 1 },
  ]);
  const [drawing] = first;
  assert.equal(drawing.name, "Plate (ø 3).pdf");
  assert.notEqual(drawing.key, source.key);
  const { etag } = await f.env.PHOTOS.head(drawing.key);
  assert.deepEqual(await f.issue([source]), first);
  assert.equal((await f.env.PHOTOS.head(drawing.key)).etag, etag);
  const [other] = await selectDrawings(f.env, f.owner.id, uuid(), [source]);
  assert.notEqual(other.key, drawing.key);
  assert.equal(
    (await f.call("/media/" + source.mediaId + "/remove", "POST")).status,
    200,
  );
  await assert.rejects(f.issue([source]), { status: 404 });
  const [revision] = await f.issue([await f.attach("B")]);
  assert.notEqual(revision.key, drawing.key);
  const options = { operationId: uuid(), revision: f.revision() };
  for (let count = 0; count < 20; count++) {
    const { status, result } = await f.call(
      "/delete",
      "POST",
      { name: "Bracket build" },
      options,
    );
    assert.equal(status, 200);
    if (result.deleted) break;
  }
  assert.equal((await f.call("/state")).status, 404);
  assert.equal(await f.env.PHOTOS.get(source.key), null);
  assert.deepEqual(await f.catalog(), []);
  const reply = await downloadDrawing(f.env, drawing);
  assert.equal(reply.headers.get("content-type"), "application/pdf");
  assert.equal(
    reply.headers.get("content-disposition"),
    "attachment; filename*=UTF-8''Plate%20%28%C3%B8%203%29.pdf",
  );
  assert.equal(reply.headers.get("cache-control"), "private, no-store");
  assert.equal(reply.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await reply.text(), pdf("A"));
  assert.equal(await (await downloadDrawing(f.env, revision)).text(), pdf("B"));
});

test("all selected PDFs must pass integrity checks before creating any order copies", async (t) => {
  const f = await setup(t);
  const a = await f.attach("A"),
    b = await f.attach("B");
  const bucket = f.env.PHOTOS;
  await bucket.put(b.key, pdf("C"));
  await assert.rejects(f.issue([a, b]), { status: 409 });
  await bucket.put(b.key, "truncated");
  await assert.rejects(f.issue([a, b]), { status: 409 });
  await bucket.delete(b.key);
  await assert.rejects(f.issue([a, b]), { status: 404 });
  assert.equal(
    (await bucket.list({ prefix: "vendor-orders/" })).objects.length,
    0,
  );
  assert.equal(await (await bucket.get(a.key)).text(), pdf("A"));
});

test("a missing, altered or mismatched released file cannot be served or silently overwritten on retry", async (t) => {
  const f = await setup(t),
    source = await f.attach("A");
  const [drawing] = await f.issue([source]);
  const bucket = f.env.PHOTOS;
  for (const change of [
    { key: source.key },
    { name: "bad\r\nheader.pdf" },
    { fileId: uuid() },
    { name: "drawing.exe" },
  ]) {
    await assert.rejects(downloadDrawing(f.env, { ...drawing, ...change }), {
      status: 404,
    });
  }
  await bucket.put(drawing.key, pdf("X"));
  await assert.rejects(downloadDrawing(f.env, drawing), { status: 409 });
  await assert.rejects(f.issue([source]), { status: 409 });
  assert.equal(await (await bucket.get(drawing.key)).text(), pdf("X"));
  await bucket.delete(drawing.key);
  await assert.rejects(downloadDrawing(f.env, drawing), { status: 404 });
});

test("a foreign object key cannot masquerade as an owned drawing even if its bytes match", async (t) => {
  const f = await setup(t);
  const drawing = await f.attach("A");
  const foreign = "project-engine/files/" + uuid() + "/" + drawing.fileId;
  await f.env.PHOTOS.put(foreign, pdf("A"));
  await f.db
    .prepare("UPDATE engine_files SET r2_key=? WHERE project_id=? AND id=?")
    .bind(foreign, f.projectId, drawing.fileId)
    .run();
  assert.deepEqual(await f.catalog(), []);
  await assert.rejects(f.issue([drawing]), { status: 404 });
});
