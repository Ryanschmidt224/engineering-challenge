import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { productionReset } from "../functions/api/production-reset.js";
import {
  loadDirectory,
  saveDirectory,
} from "../functions/api/team-directory.js";
import { loadSiteBackupState } from "../functions/api/site-backup-state.js";

async function prepare(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const { db, env, owner } = f;
  const dir = await loadDirectory(env, owner.id);
  dir.data.vendors.push({
    id: crypto.randomUUID(),
    name: "Outside company",
    archived: false,
    aliases: [],
  });
  await saveDirectory(env, dir);
  await upload(f, "drawing.pdf", "%PDF-1.4");
  db.sqlite.exec(
    "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json_object('operations',json_array(json_object('title','Mill'))));",
  );
  const preview = () => productionReset(env, owner.id);
  const { counts, token } = await preview();
  assert.equal(counts.manufacturingOperations, 1);
  assert.equal(counts.vendors, 1);
  const apply = () =>
    productionReset(env, owner.id, { confirmation: "RESET PRODUCTION", token });
  return { ...f, preview, dir, apply, counts };
}

test("a verified whole site backup precedes the joint directory and production reset", async (t) => {
  const { env, owner, preview, apply, dir, counts } = await prepare(t);
  const result = await apply();
  assert.ok(result.completed);
  const { state } = await loadSiteBackupState(env.PHOTOS);
  assert.equal(state.attempt.state, "success");
  assert.equal(state.snapshots[0].bytes, result.backupBytes);
  const after = (await preview()).counts;
  for (const key of ["parts", "files", "projects", "people"])
    assert.equal(after[key], counts[key]);
  assert.equal(after.manufacturingPlans, 0);
  const current = await loadDirectory(env, owner.id);
  assert.deepEqual(current.data.people, dir.data.people);
  assert.deepEqual(current.data.vendors, []);
  await assert.rejects(apply(), { status: 409 });
});
test("failed backups and changed records prevent the reset", async (t) => {
  const { db, env, preview, apply, counts } = await prepare(t);
  const put = env.PHOTOS.createMultipartUpload;
  env.PHOTOS.createMultipartUpload = async () => {
    throw Error("simulated outage");
  };
  await assert.rejects(apply(), /simulated outage/);
  env.PHOTOS.createMultipartUpload = put;
  assert.deepEqual((await preview()).counts, counts);
  db.sqlite.exec("UPDATE engine_projects SET revision='changed'");
  await assert.rejects(apply(), { status: 409 });
  assert.deepEqual((await preview()).counts, counts);
});
