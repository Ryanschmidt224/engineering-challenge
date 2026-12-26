import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import {
  loadDirectory,
  saveDirectory,
} from "../functions/api/team-directory.js";
import { newManufacturingSetup } from "../assets/manufacturing/model.js";
import { specsFor } from "../assets/manufacturing/spec-model.js";

const id = () => crypto.randomUUID();
function ok({ status, result }) {
  assert.equal(status, 200, JSON.stringify(result));
  return result;
}
function selectDrawing(op, fileId) {
  op.specs.drawingId = fileId;
  op.specs.fields.find((field) => field.type === "document").value = fileId;
  return op;
}
function operation(fileId) {
  return selectDrawing(
    {
      id: id(),
      title: "Anodize",
      source: "outside",
      details: [],
      specs: specsFor("Anodize"),
    },
    fileId,
  );
}
async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const support = async () =>
    (
      await upload(
        f,
        "Bracket.PDF",
        "%PDF-1.7\r\n% " + id() + "\r\n%%EOF\r\n",
        "support",
      )
    ).fileId;
  const link = async (fileId, itemId = f.itemId, options) =>
    ok(
      await f.call(
        "/media",
        "POST",
        { role: "drawing", fileId, itemId },
        options,
      ),
    );
  const remove = async (mediaId) =>
    ok(await f.call("/media/" + mediaId + "/remove", "POST"));
  const save = (op, options) =>
    f.call(
      "/items/" + f.itemId + "/manufacturing",
      "PATCH",
      { plan: { ...newManufacturingSetup(), operations: [op] } },
      options,
    );
  const saved = async (op, options) =>
    ok(await save(op, options)).plan.operations[0];
  const current = async () =>
    ok(await f.call("/state")).items.find((i) => i.id === f.itemId).fields
      .manufacturing.operations[0];
  const fileId = await support();
  const {
    mediaIds: [mediaId],
  } = await link(fileId);
  return { ...f, support, link, remove, save, saved, current, fileId, mediaId };
}

test("drawing checks are server-attributed, retry safe, and retained only for unchanged specs", async (t) => {
  const f = await setup(t);
  const directory = await loadDirectory(f.env, f.owner.id);
  const person = directory.data.people.find(
    (p) => p.id !== directory.data.ownerPersonId,
  );
  directory.data.ownerPersonId = person.id;
  await saveDirectory(f.env, directory);
  const op = operation(f.fileId);
  op.specs.verify = true;
  const now = Date.now();
  const options = { operationId: id(), revision: f.revision() };
  const checked = await f.saved(op, options);
  const proof = checked.specs.verified;
  assert.equal(checked.specs.verify, undefined);
  assert.equal(proof.by, person.name);
  assert.equal(proof.version, f.fileId);
  assert.ok(Date.parse(proof.at) >= now && Date.parse(proof.at) <= Date.now());
  assert.deepEqual(await f.saved(op, options), checked);
  const fake = structuredClone(checked);
  fake.specs.verified.by = "Another employee";
  assert.equal((await f.save(fake)).status, 400);
  assert.equal((await f.save({ ...checked, id: id() })).status, 400);
  checked.partCost = 3;
  assert.deepEqual((await f.saved(checked)).specs.verified, proof);
  const olderTab = { ...checked, partCost: 4 };
  delete olderTab.specs;
  assert.deepEqual((await f.saved(olderTab)).specs, checked.specs);
  checked.specs.fields[1].value = "0.0005 in";
  const updated = await f.saved(checked);
  assert.equal(updated.specs.verified, undefined);
  assert.equal((await f.save(checked)).status, 400);
  updated.specs.verify = true;
  const next = await f.saved(updated);
  next.specs.fields[1].seeDrawing = true;
  const changed = await f.saved(next);
  assert.equal(changed.specs.verified, undefined);
  assert.equal(changed.specs.fields[1].value, "0.0005 in");
  changed.specs.verify = true;
  const uncheck = await f.saved(changed);
  delete uncheck.specs.verified;
  assert.equal((await f.saved(uncheck)).specs.verified, undefined);
});

test("verification requires a saved print on this item, including additional document fields", async (t) => {
  const f = await setup(t);
  const op = operation("");
  op.specs.verify = true;
  assert.equal((await f.save(op)).status, 400);
  const wrong = await f.support();
  assert.equal((await f.save(selectDrawing(op, wrong))).status, 400);
  const other = ok(
    await f.call("/items", "POST", { details: { name: "Other", fields: {} } }),
  );
  await f.link(wrong, other.itemId);
  assert.equal((await f.save(op)).status, 400);
  delete op.specs.verify;
  assert.equal((await f.save(op)).status, 400);
  selectDrawing(op, f.fileId);
  const doc = op.specs.fields.find((field) => field.type === "document");
  op.specs.fields.push({
    ...doc,
    id: "process",
    label: "Process instructions",
    value: wrong,
  });
  assert.equal((await f.save(op)).status, 400);
  op.specs.fields.pop();
  op.specs.fields[0].required = true;
  assert.equal((await f.saved(op)).specs.verified, undefined);
  op.specs.verify = true;
  assert.equal((await f.save(op)).status, 400);
  op.specs.fields[0].seeDrawing = true;
  assert.ok((await f.saved(op)).specs.verified);
  const second = await f.support();
  await f.link(second, other.itemId);
  assert.ok((await f.current()).specs.verified);
});

test("PDF add and removal invalidate existing checks atomically, even with the same name or restored file set", async (t) => {
  const f = await setup(t);
  const op = operation(f.fileId);
  op.specs.verify = true;
  await f.saved(op);
  assert.equal((await f.link(f.fileId)).noop, true);
  assert.ok((await f.current()).specs.verified);
  const next = await f.support();
  const revision = f.revision();
  const {
    mediaIds: [secondMedia],
  } = await f.link(next);
  assert.equal((await f.save(op, { revision })).status, 409);
  assert.equal((await f.current()).specs.verified, undefined);
  await f.remove(secondMedia);
  assert.equal((await f.current()).specs.verified, undefined);
  await f.link(next);
  const checked = await f.saved(op);
  assert.equal(
    checked.specs.verified.version,
    [next, f.fileId].sort().join("/"),
  );
  const swapped = await f.saved(selectDrawing(checked, next));
  assert.equal(swapped.specs.verified, undefined);
  await f.saved(op);
  await f.remove(f.mediaId);
  const removed = await f.current();
  assert.equal(removed.specs.verified, undefined);
  // A prior drawing may remain visible for correction. It cannot be reverified.
  assert.equal(
    (await f.saved({ ...removed, partCost: 6 })).specs.drawingId,
    f.fileId,
  );
  assert.equal((await f.save(op)).status, 400);
  assert.ok((await f.saved(selectDrawing(op, next))).specs.verified);
});
