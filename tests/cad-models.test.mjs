import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { vendorCopyType } from "../assets/cad-vendor-model.js";
import {
  drawingCatalog,
  selectDrawings,
  downloadDrawing,
} from "../functions/api/vendor-files.js";
const ok = ({ status, result }) => {
  assert.equal(status, 200, JSON.stringify(result));
  return result;
};
test("Saved model history ties resends to immutable files, requires same-revision review and keeps previous copies downloadable", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId + "/cad-models";
  const copy = async (bytes) =>
    (
      await upload(f, "P101 - Square.sldprt", bytes, "support", {
        contentType: vendorCopyType,
      })
    ).fileId;
  const save = (fileId, revision, extra = {}) =>
    f.call(path, "POST", { fileId, revision, ...extra });
  const id = await copy("before");
  const first = ok(await save(id, "A"));
  const initial = ok(await f.call("/state")).cad_models[0];
  assert.equal(initial.payload.fileId, id);
  assert.equal(initial.payload.change, "Original model");
  assert.equal(initial.payload.actorId, f.owner.id);
  assert.match(
    initial.payload.name,
    /^P101 - Square Rev A [A-Z][a-z]{2}_\d{2}_\d{4}\.sldprt$/,
  );
  const next = await copy("after");
  assert.equal((await save(next, "A")).status, 400);
  assert.equal(
    (
      await save(next, "A", {
        reviewed: true,
        reason: "Reviewed",
        reviewedId: crypto.randomUUID(),
      })
    ).status,
    400,
  );
  const reviewed = ok(
    await save(next, "A", {
      reviewed: true,
      reason: "Working prototype",
      reviewedId: first.eventId,
    }),
  );
  assert.notEqual(first.eventId, reviewed.eventId);
  assert.equal((await save(await copy("after"), "A")).status, 400);
  ok(await save(await copy("after"), "B"));
  const catalog = await drawingCatalog(f.env, f.owner.id);
  assert.equal(catalog.length, 3);
  assert.equal(catalog[0].revision, "B");
  assert.equal(catalog.filter((x) => x.model && x.revision === "A").length, 2);
  assert.deepEqual(await drawingCatalog(f.env, "not-owner"), []);
  const [manifest] = await selectDrawings(
    f.env,
    f.owner.id,
    crypto.randomUUID(),
    [{ projectId: f.projectId, fileId: id }],
  );
  const download = await downloadDrawing(f.env, manifest);
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  assert.equal(await download.text(), "before");
  f.db.sqlite.exec(
    "CREATE TABLE inventory_routes(owner_id TEXT,kind TEXT,payload TEXT)",
  );
  const add = f.db.sqlite.prepare(
    "INSERT INTO inventory_routes VALUES(?, 'batches', ?)",
  );
  const older = {
    round: 1,
    issuedAt: "2026-12-20T13:30:00.000Z",
    issuedBy: "Team lead",
    files: [manifest],
    vendors: [{ name: "Shop", accessHash: "private" }],
  };
  const request = JSON.stringify({
    ...older,
    recordType: "vendorRequest",
    number: 15,
    round: 2,
    issuedAt: "2026-12-21T11:00:00.000Z",
    packages: [older],
    files: [],
  });
  add.run("someone-else", request);
  const history = async () => ok(await f.call(path)).releases;
  assert.deepEqual(await history(), []);
  add.run(f.owner.id, request);
  assert.deepEqual(await history(), [
    {
      fileId: id,
      at: older.issuedAt,
      actor: older.issuedBy,
      vendor: "Shop",
      number: "RFQ 15",
      label: "Package 1",
    },
  ]);
  const packet = {
    sent: "2025-08-01",
    sender: "Buyer",
    vendor: "Shop",
    revision: "A",
    fileIds: [id],
    modelId: first.eventId,
    check: "Not complete",
  };
  const send = (extra) =>
    f.call("/items/" + f.itemId + "/cad-sends", "POST", {
      ...packet,
      ...extra,
    });
  assert.equal((await send({ revision: "B" })).status, 400);
  assert.equal((await send({ fileIds: [next] })).status, 400);
  ok(await send({}));
  ok(
    await send({
      vendor: "Another vendor",
      check: "Complete",
      checkNotes: "Manual review",
    }),
  );
  const state = ok(await f.call("/state"));
  assert.equal(state.cad_sends.length, 2);
  assert.equal(state.cad_models.length, 3);
  assert.ok(
    state.cad_sends.every(
      (s) => s.payload.fileIds[0] === id && s.payload.modelId === first.eventId,
    ),
  );
});
