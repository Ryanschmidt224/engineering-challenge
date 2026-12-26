import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

test("Workers can compact, verify and retrieve a private monthly work order volume", async (t) => {
  // Exercise native compression, conditional R2 writes and actual D1 JSON
  // queries. This isolated Worker has no account data or public route.
  const bundled = await build({
    stdin: {
      contents: `
   import {archiveClosedOrders,loadJobHistory} from "./functions/api/work-order-archive.js";
   export default {async fetch(request,env){
    const count=await archiveClosedOrders(env,new Date("2027-01-01T09:17:00Z"));
    const row=await env.WORKSHOP_DB.prepare("SELECT payload FROM inventory_routes WHERE id='job'").first();
    const job=JSON.parse(row.payload);
    return Response.json({count,job,full:await loadJobHistory(env.PHOTOS,"owner",job)});
   }};
  `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "esm",
    write: false,
    platform: "browser",
  });
  const worker = new Miniflare({
    modules: true,
    script: bundled.outputFiles[0].text,
    compatibilityDate: "2026-07-30",
    d1Databases: ["WORKSHOP_DB"],
    r2Buckets: ["PHOTOS"],
  });
  t.after(() => worker.dispose());
  const db = await worker.getD1Database("WORKSHOP_DB");
  await db
    .prepare(
      "CREATE TABLE inventory_routes(owner_id TEXT,kind TEXT,id TEXT,payload TEXT)",
    )
    .run();
  const job = {
    id: "job",
    recordType: "workOrder",
    completedAt: "2026-12-28T09:00:00.000Z",
    historyNotes: { part: "Bore Ø25 mm" },
    templates: [],
    operations: [
      {
        id: "op1",
        title: "Mill",
        details: [{ kind: "procedure", value: "Machine the bearing pocket." }],
      },
    ],
  };
  const insert = db.prepare(
    "INSERT INTO inventory_routes VALUES ('owner','batches','job',?)",
  );
  await insert.bind(JSON.stringify(job)).run();
  const archive = async () => {
    const response = await worker.dispatchFetch(
      "https://history.example.test/",
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await archive();
  assert.equal(first.count, 1);
  assert.equal(first.job.historySummary, true);
  assert.deepEqual(first.job.operations[0].details, []);
  assert.equal(first.full.historyNotes.part, job.historyNotes.part);
  assert.deepEqual(first.full.operations, job.operations);
  // Simulate an interrupted database write after upload. Retry must reuse
  // the verified object and preserve later assembly service events.
  await db
    .prepare("UPDATE inventory_routes SET payload=?")
    .bind(JSON.stringify({ ...job, assemblyHistory: [{ note: "Service" }] }))
    .run();
  const second = await archive();
  assert.equal(second.count, 1);
  assert.equal(second.full.assemblyHistory[0].note, "Service");
  assert.equal((await archive()).count, 0);
  assert.equal(
    (await (await worker.getR2Bucket("PHOTOS")).list()).objects.length,
    1,
  );
});
