import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare, Log, LogLevel } from "miniflare";
test("native hosted-recovery helper restores guarded D1/R2 data and audits bytes after redeployment", async () => {
  const bundled = (
    await build({
      entryPoints: ["scripts/recovery/worker.js"],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
    })
  ).outputFiles[0].text;
  const options = {
    modules: true,
    script: bundled,
    compatibilityDate: "2026-07-30",
    bindings: { TARGET_NAME: "bs-recovery-123-1", RPC_KEY: "synthetic-key" },
    d1Databases: { WORKSHOP_DB: "isolated-guard-test" },
    r2Buckets: { PHOTOS: "isolated-guard-test" },
    log: new Log(LogLevel.ERROR),
  };
  const runtime = new Miniflare(options);
  const call = (path, body) =>
    runtime.dispatchFetch("https://isolated.example.test" + path, {
      method: "POST",
      headers: {
        authorization: "Bearer synthetic-key",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  try {
    let reply = await call("/restore", {
      statements: [
        "CREATE TABLE probe(id INTEGER PRIMARY KEY,value BLOB)",
        "INSERT INTO probe VALUES(1,X'00FF')",
      ],
    });
    assert.equal(reply.status, 200);
    const form = new FormData();
    form.append(
      "metadata",
      JSON.stringify({
        key: "private-fixture",
        httpMetadata: { contentType: "application/octet-stream" },
        customMetadata: { purpose: "synthetic-only" },
      }),
    );
    form.append("bytes", new Blob([new Uint8Array([0, 255])]), "fixture");
    const upload = new Request("https://isolated.example.test/object", {
      method: "POST",
      body: form,
    });
    reply = await runtime.dispatchFetch(
      "https://isolated.example.test/object",
      {
        method: "POST",
        headers: {
          authorization: "Bearer synthetic-key",
          "content-type": upload.headers.get("content-type"),
        },
        body: await upload.arrayBuffer(),
      },
    );
    assert.equal(reply.status, 200);
    reply = await call("/audit", { objects: [{ key: "private-fixture" }] });
    assert.equal(reply.status, 200);
    const audit = await reply.json();
    assert.equal(audit.rows, 1);
    assert.equal(audit.tables, 1);
    assert.equal(audit.foreignKeyErrors, 0);
    assert.equal(
      audit.objects[0].sha256,
      "06eb7d6a69ee19e5fbdf749018d3d2abfa04bcbd1365db312eb86dc7169389b8",
    );
    // Re-uploading code represents a new isolate; persistence is bound to stores.
    await runtime.setOptions({
      ...options,
      script: bundled + "\n// cold restart",
    });
    reply = await call("/audit", { objects: [{ key: "private-fixture" }] });
    assert.deepEqual((await reply.json()).tableDigests, audit.tableDigests);
    assert.equal(
      (await call("/restore", { statements: ["DROP TABLE probe"] })).status,
      500,
    );
    assert.equal((await call("/empty", {})).status, 200);
    assert.equal(
      (await (await runtime.getR2Bucket("PHOTOS")).list()).objects.length,
      0,
    );
  } finally {
    await runtime.dispose();
  }
});
