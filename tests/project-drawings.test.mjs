import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { detailsFor } from "../assets/project-editors.js";
import {
  requirePdfBytes,
  requirePdfDrawing,
} from "../assets/cad-link-model.js";

const origin = "https://preview.example.test",
  base = origin + "/api/project-engine/projects/";
const pdf = (note) => "%PDF-1.7\r\n% " + note + "\n%%EOF\r\n";
const ok = ({ status, result }) => {
  assert.equal(status, 200, JSON.stringify(result));
  return result;
};
const uploadDrawing = async (
  f,
  bytes,
  name = "Bracket.PDF",
  contentType = "application/pdf",
) => (await upload(f, name, bytes, "support", { contentType })).fileId;
const add = (f, fileId, itemId, options) =>
  f.call("/media", "POST", { role: "drawing", fileId, itemId }, options);
const download = (f, fileId, owner = f.owner, projectId = f.projectId) =>
  handleProjectWorkspace(
    new Request(base + projectId + "/files/" + fileId + "?inline=1"),
    f.env,
    owner,
  );

test("drawing records coexist with linked and legacy CAD, preserve same-name uploads and soft-remove independently", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const old = await upload(f, "legacy.dat", "Retained CAD");
  const details = detailsFor(ok(await f.call("/state")).items[0]);
  const links = [
    {
      id: crypto.randomUUID(),
      kind: "file",
      name: "Model",
      url: "https://www.dropbox.com/scl/fi/sample/bracket.sldprt",
    },
  ];
  details.fields.cad_links = links;
  ok(await f.call("/items/" + f.itemId, "PATCH", { details }));
  const a = await uploadDrawing(f, pdf("Revision A")),
    b = await uploadDrawing(f, pdf("Revision B".repeat(200)));
  const options = { operationId: crypto.randomUUID(), revision: f.revision() };
  const saved = ok(await add(f, a, f.itemId, options)),
    id = saved.mediaIds[0];
  assert.deepEqual(ok(await add(f, a, f.itemId, options)), saved);
  assert.equal(ok(await add(f, a, f.itemId)).noop, true);
  assert.equal(
    (await add(f, b, f.itemId, { revision: options.revision })).status,
    409,
  );
  ok(await add(f, b, f.itemId));
  const s = ok(await f.call("/state"));
  assert.deepEqual(s.items[0].fields.cad_links, links);
  assert.deepEqual(
    s.file_links
      .filter((l) => l.active && l.role === "engineering")
      .map((l) => l.file_id),
    [old.fileId],
  );
  assert.deepEqual(
    s.media.map((m) => m.file_id),
    [a, b],
  );
  assert.ok(
    s.media.every(
      (m) =>
        m.role === "drawing" &&
        m.active &&
        m.item_id === f.itemId &&
        m.created_at,
    ),
  );
  assert.equal(
    (
      await f.call("/media/main-picture", "POST", {
        mediaId: id,
        itemId: f.itemId,
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.call("/media/reorder", "POST", { ids: [id], itemId: f.itemId }))
      .status,
    400,
  );
  ok(await f.call("/media/" + id + "/remove", "POST"));
  const media = ok(await f.call("/state")).media;
  assert.ok(!media[0].active && media[0].removed_at && media[1].active);
  const original = await download(f, a);
  assert.match(original.headers.get("content-disposition"), /^attachment;/);
  assert.equal(await original.text(), pdf("Revision A"));
  assert.equal((await download(f, b, { id: "not-the-owner" })).status, 404);
});

test("drawing admission checks project, active owner, upload status, PDF name, MIME and stored bytes", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  requirePdfDrawing("Bracket.PDF", "");
  const bytes = new TextEncoder().encode(pdf("Browser fixture"));
  requirePdfBytes(bytes.slice(0, 16).buffer, bytes.buffer);
  const unfinished = ok(
    await f.call("/files/prepare", "POST", {
      name: "waiting.pdf",
      content_type: "application/pdf",
    }),
  );
  assert.equal((await add(f, unfinished.fileId, f.itemId)).status, 400);
  for (const [body, name, type] of [
    ["", "empty.pdf"],
    ["%PDF-1.4\ntruncated"],
    ["wrong header\n%%EOF"],
    [pdf("A") + "trailing content"],
    [pdf("A"), "wrong.txt"],
    [pdf("A"), "wrong.pdf", "image/png"],
  ]) {
    const fileId = await uploadDrawing(f, body, name, type);
    const response = await add(f, fileId, f.itemId);
    assert.equal(response.status, 400);
    assert.match(response.result.error, /PDF/);
  }
  const valid = await uploadDrawing(f, pdf("A"));
  assert.equal((await add(f, valid, crypto.randomUUID())).status, 404);
  assert.equal(
    (await add(f, valid, null, { owner: { id: "other" } })).status,
    404,
  );
  assert.equal(
    (await f.call("/media", "POST", { fileId: valid, role: "photo" })).status,
    400,
  );
  const key = ok(await f.call("/state")).files.find(
    (file) => file.id === valid,
  ).r2_key;
  await f.env.PHOTOS.delete(key);
  assert.equal((await add(f, valid, null)).status, 404);
  assert.deepEqual(ok(await f.call("/state")).media, []);
});

test("project and assembly drawings with private file bytes round-trip through backup and restore", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const assembly = ok(
    await f.call("/items", "POST", {
      details: { name: "Assembly", is_assembly: true },
    }),
  );
  const projectFile = await uploadDrawing(
    f,
    pdf("Project"),
    "layout.pdf",
    "application/octet-stream",
  );
  const assemblyFile = await uploadDrawing(f, pdf("Assembly"));
  ok(await add(f, projectFile, null));
  ok(await add(f, assemblyFile, assembly.itemId));
  const backup = await handleProjectWorkspace(
    new Request(base + f.projectId + "/export"),
    f.env,
    f.owner,
  );
  assert.equal(backup.status, 200);
  const copy = crypto.randomUUID(),
    restore = await handleProjectWorkspace(
      new Request(base + copy + "/import-copy?name=Drawing-copy", {
        method: "POST",
        headers: {
          origin,
          "x-operation-id": crypto.randomUUID(),
          "x-project-revision": "new",
        },
        body: await backup.text(),
      }),
      f.env,
      f.owner,
    );
  assert.equal(restore.status, 200, await restore.clone().text());
  const state = await (
    await handleProjectWorkspace(
      new Request(base + copy + "/state"),
      f.env,
      f.owner,
    )
  ).json();
  assert.deepEqual(
    state.media,
    ok(await f.call("/state")).media.map((row) => ({
      ...row,
      project_id: copy,
    })),
  );
  assert.equal(
    await (await download(f, projectFile, f.owner, copy)).text(),
    pdf("Project"),
  );
  assert.equal(
    await (await download(f, assemblyFile, f.owner, copy)).text(),
    pdf("Assembly"),
  );
});
