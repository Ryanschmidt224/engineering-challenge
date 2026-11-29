import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  recoveryName,
  assertTarget,
  metadata,
  SOURCE_BUCKET,
} from "../scripts/recovery/guards.mjs";
import worker from "../scripts/recovery/worker.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  name = recoveryName("123", "1");
test("hosted recovery metadata binds only a new test database/bucket; source is explicit and removable", () => {
  assert.throws(() => assertTarget("engineering-challenge", name));
  assert.throws(() => assertTarget(SOURCE_BUCKET, name));
  assert.throws(() => recoveryName("../production", "1"));
  const before = metadata(name, id, "x".repeat(64), "y".repeat(64), true),
    after = metadata(name, id, "x".repeat(64), "y".repeat(64));
  assert.equal(
    before.bindings.find((b) => b.name === "SOURCE_READONLY").bucket_name,
    SOURCE_BUCKET,
  );
  assert.equal(
    after.bindings.some((b) => b.name === "SOURCE_READONLY"),
    false,
  );
  assert.equal(
    after.bindings.find((b) => b.name === "PHOTOS").bucket_name,
    name,
  );
  assert.equal(after.bindings.find((b) => b.name === "WORKSHOP_DB").id, id);
  assert.equal(before.observability.enabled, false);
});
test("hosted recovery denies missing auth and refuses all target writes while production read binding exists", async () => {
  const db = new TestD1(),
    bucket = new TestR2();
  let reads = 0;
  const env = {
    TARGET_NAME: name,
    RPC_KEY: "synthetic-rpc",
    WORKSHOP_DB: db,
    PHOTOS: bucket,
    SOURCE_READONLY: {
      get() {
        reads++;
        throw Error("Must not read source");
      },
    },
  };
  try {
    for (const path of [
      "/restore",
      "/object",
      "/empty",
      "/audit",
      "/application",
    ]) {
      let r = await worker.fetch(
        new Request("https://recovery.example.test" + path, { method: "POST" }),
        env,
      );
      assert.equal(r.status, 404);
      r = await worker.fetch(
        new Request("https://recovery.example.test" + path, {
          method: "POST",
          headers: { authorization: "Bearer synthetic-rpc" },
        }),
        env,
      );
      assert.equal(r.status, 409);
    }
    assert.equal(reads, 0);
    assert.equal((await bucket.list()).objects.length, 0);
  } finally {
    db.close();
  }
});
test("hosted SQL restore refuses nonempty targets and cleanup touches only the target binding", async () => {
  const db = new TestD1(),
    bucket = new TestR2();
  const env = {
    TARGET_NAME: name,
    RPC_KEY: "synthetic-rpc",
    WORKSHOP_DB: db,
    PHOTOS: bucket,
  };
  const call = (path, data) =>
    worker.fetch(
      new Request("https://recovery.example.test" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer synthetic-rpc",
          "content-type": "application/json",
        },
        body: JSON.stringify(data),
      }),
      env,
    );
  try {
    await bucket.put("test-only", "bytes");
    let r = await call("/restore", {
      statements: ["CREATE TABLE probe(id INTEGER)"],
    });
    assert.equal(r.status, 500);
    assert.equal((await bucket.list()).objects.length, 1);
    r = await call("/empty", {});
    assert.equal(r.status, 200);
    assert.equal((await bucket.list()).objects.length, 0);
    r = await call("/restore", {
      statements: [
        "CREATE TABLE probe(id INTEGER)",
        "INSERT INTO probe VALUES(1)",
      ],
    });
    assert.equal(r.status, 200);
    r = await call("/restore", { statements: ["DROP TABLE probe"] });
    assert.equal(r.status, 500);
    assert.equal(
      (await db.prepare("SELECT count(*) AS n FROM probe").first()).n,
      1,
    );
  } finally {
    db.close();
  }
});
test("hosted workflow never exports private recovery material or exposes the token to dependency installation", async () => {
  const yaml = await readFile(".github/workflows/hosted-recovery.yml", "utf8");
  assert.ok(
    yaml.indexOf("npm ci") < yaml.indexOf("BUILDINGSCHMIDT_RECOVERY_CF_TOKEN"),
  );
  assert.match(yaml, /path: test-results\/hosted-recovery-summary.json/);
  assert.doesNotMatch(
    yaml,
    /pull_request_target|actions\/upload-artifact[^\n]*\n[^]*path: \.|continue-on-error: true/,
  );
  const source = await readFile("scripts/recovery/worker.js", "utf8");
  assert.doesNotMatch(
    source,
    /SOURCE_READONLY\.(put|delete|createMultipartUpload)/,
  );
  assert.match(source, /if\(env.SOURCE_READONLY\)|if \(env.SOURCE_READONLY\)/);
});
