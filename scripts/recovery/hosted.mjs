// One bounded private rehearsal. All Cloudflare mutations are name/ID guarded.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import {
  ACCOUNT,
  SOURCE_BUCKET,
  recoveryName,
  assertTarget,
  metadata,
} from "./guards.mjs";
const token = process.env.BUILDINGSCHMIDT_RECOVERY_CF_TOKEN;
assert.ok(token, "Recovery secret is missing");
assert.equal(
  process.env.GITHUB_REPOSITORY,
  "Ryanschmidt224/engineering-challenge",
);
assert.ok(
  [
    "refs/heads/codex/recovery-performance",
    "refs/heads/codex/restored-owner-login",
  ].includes(process.env.GITHUB_REF),
);
const ownerLogin = process.env.RECOVERY_OWNER_LOGIN === "1";
let ownerDeadline = 0;
const name = recoveryName(
  process.env.GITHUB_RUN_ID,
  process.env.GITHUB_RUN_ATTEMPT,
);
assertTarget(name, name);
const root = await mkdtemp(join(tmpdir(), "private-bs-recovery-"));
const rpc = randomBytes(48).toString("base64url"),
  signing = randomBytes(48).toString("base64url");
let dbId = null,
  bucketCreated = false,
  workerCreated = false;
let baseURL;
const scriptPath = "/workers/scripts/" + name;
const api = async (path, method = "GET", body = null, allow404 = false) => {
  const headers = { authorization: "Bearer " + token };
  if (body && !(body instanceof FormData))
    headers["content-type"] = "application/json";
  const r = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" + ACCOUNT + path,
    {
      method,
      headers,
      body:
        body instanceof FormData
          ? body
          : body
            ? JSON.stringify(body)
            : undefined,
      signal: AbortSignal.timeout(60000),
    },
  );
  if (allow404 && r.status === 404) return null;
  if (!r.ok)
    throw Error(
      "Cloudflare API " +
        method +
        " " +
        path.split("?")[0] +
        " returned " +
        r.status,
    );
  const data = await r.json();
  if (!data.success)
    throw Error("Cloudflare operation failed: " + path.split("?")[0]);
  return data.result;
};
const workerResponse = async (path, method = "GET", body = null) => {
  const r = await fetch(baseURL + path, {
    method,
    headers: {
      authorization: "Bearer " + rpc,
      ...(body && !(body instanceof FormData)
        ? { "content-type": "application/json" }
        : {}),
    },
    body:
      body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw Error("Isolated worker " + path + " returned " + r.status);
  return r;
};
const call = async (...args) => (await workerResponse(...args)).json();
const bundled = (
  await build({
    entryPoints: ["scripts/recovery/worker.js"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  })
).outputFiles[0].text;
async function upload(source, nonce) {
  assertTarget(name, name);
  assert.ok(dbId);
  const form = new FormData();
  form.append(
    "metadata",
    new Blob(
      [
        JSON.stringify({
          ...metadata(name, dbId, rpc, signing, source),
          bindings: [
            ...metadata(name, dbId, rpc, signing, source).bindings,
            ...(ownerDeadline
              ? [
                  {
                    name: "OWNER_CHECK_UNTIL",
                    type: "plain_text",
                    text: String(ownerDeadline),
                  },
                ]
              : []),
          ],
        }),
      ],
      {
        type: "application/json",
      },
    ),
  );
  form.append(
    "recovery.js",
    new Blob([bundled + "\n// deployment " + nonce], {
      type: "application/javascript+module",
    }),
    "recovery.js",
  );
  workerCreated = true;
  await api(scriptPath, "PUT", form);
}
async function ready(source) {
  for (let i = 0; i < 15; i++) {
    try {
      const result = await call("/ping");
      if (result.target === name && result.sourceBound === source) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw Error("Isolated deployment not ready");
}
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = {
  target: name,
  hosted: true,
  sourceBucketWrites: 0,
  productionDatabaseBound: false,
  originalOwnerPasswordTested: false,
};
try {
  // This only reads resource metadata. A collision stops before any mutation.
  assert.equal(
    await api(scriptPath, "GET", null, true),
    null,
    "Worker name already exists",
  );
  assert.equal(
    await api("/r2/buckets/" + name, "GET", null, true),
    null,
    "Bucket name already exists",
  );
  const domain = await api("/workers/subdomain");
  assert.match(domain.subdomain, /^[a-z0-9-]+$/);
  baseURL = "https://" + name + "." + domain.subdomain + ".workers.dev";
  const db = await api("/d1/database", "POST", { name });
  assert.equal(db.name, name);
  dbId = db.uuid;
  assert.match(dbId, /^[a-f\d-]{36}$/);
  bucketCreated = true;
  await api("/r2/buckets", "POST", { name });
  await upload(true, "source");
  await api(scriptPath + "/subdomain", "POST", {
    enabled: true,
    previews_enabled: false,
  });
  await ready(true);
  const archive = join(root, "archive.bsbackup"),
    response = await workerResponse("/source");
  report.archiveCreatedAt = response.headers.get("x-archive-created");
  const { createWriteStream } = await import("node:fs");
  const { Readable } = await import("node:stream");
  const { pipeline } = await import("node:stream/promises");
  let bytes = 0;
  const guarded = async function* (stream) {
    for await (const chunk of stream) {
      bytes += chunk.length;
      if (bytes > 512 * 1024 * 1024) throw Error("Archive exceeds limit");
      yield chunk;
    }
  };
  await pipeline(
    Readable.from(guarded(Readable.fromWeb(response.body))),
    createWriteStream(archive, { mode: 0o600 }),
  );
  report.archiveBytes = bytes;
  // Remove the production read binding before restoring any target data.
  await upload(false, "target");
  await ready(false);
  const extracted = join(root, "verified");
  const verified = spawnSync(
    "python",
    ["scripts/verify-site-backup.py", archive, "--extract", extracted],
    { encoding: "utf8" },
  );
  assert.equal(verified.status, 0, "Private archive validation failed");
  const split = spawnSync(
    "python",
    ["tests/helpers/recovery-sql.py", join(extracted, "database.sql")],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(split.status, 0, "Private SQL splitting failed");
  const objects = JSON.parse(
    await readFile(join(extracted, "objects.json"), "utf8"),
  );
  await call("/restore", "POST", { statements: JSON.parse(split.stdout) });
  for (const object of objects) {
    const form = new FormData();
    form.append("metadata", JSON.stringify(object));
    form.append(
      "bytes",
      new Blob([await readFile(join(extracted, object.localFile))]),
      "private-object",
    );
    await call("/object", "POST", form);
  }
  const reference = spawnSync(
    "python",
    [
      "-c",
      `import sqlite3,json,pathlib,sys
c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row;c.executescript(pathlib.Path(sys.argv[1]).read_text())
names=[r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*'")]
v=lambda x:{'blob':list(x)} if isinstance(x,bytes) else x
print(json.dumps({n:[{k:v(x) for k,x in dict(r).items()} for r in c.execute('SELECT * FROM '+chr(34)+n+chr(34))] for n in names}))`,
      join(extracted, "database.sql"),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(reference.status, 0, "Reference SQL restoration failed");
  const expectedTables = JSON.parse(reference.stdout);
  const audit = await call("/audit", "POST", {
    objects: objects.map((o) => ({ key: o.key })),
  });
  assert.equal(audit.foreignKeyErrors, 0);
  for (const [table, rows] of Object.entries(expectedTables)) {
    const normalized = rows
      .map((row) =>
        JSON.stringify(
          Object.fromEntries(
            Object.entries(row).sort(([a], [b]) => a.localeCompare(b)),
          ),
        ),
      )
      .sort();
    assert.equal(
      audit.tableDigests[table],
      hash(JSON.stringify(normalized)),
      "Restored table mismatch",
    );
  }
  for (let i = 0; i < objects.length; i++) {
    assert.equal(
      audit.objects[i].sha256,
      hash(await readFile(join(extracted, objects[i].localFile))),
      "Object byte mismatch",
    );
    assert.ok(
      isDeepStrictEqual(audit.objects[i].httpMetadata, objects[i].httpMetadata),
      "HTTP metadata mismatch",
    );
    assert.ok(
      isDeepStrictEqual(
        audit.objects[i].customMetadata,
        objects[i].customMetadata,
      ),
      "Custom metadata mismatch",
    );
  }
  report.tables = audit.tables;
  report.rows = audit.rows;
  report.objects = objects.length;
  report.databaseRowsMatch = true;
  report.objectBytesAndMetadataMatch = true;
  report.foreignKeyErrors = 0;
  await upload(false, "cold-restart");
  await ready(false);
  const after = await call("/audit", "POST", { objects: [] });
  assert.deepEqual(after.tableDigests, audit.tableDigests);
  report.redeploymentPersistence = true;
  if (ownerLogin) {
    ownerDeadline = Date.now() + 10 * 60 * 1000;
    await upload(false, "owner-login");
    await ready(false);
    console.log("OWNER_CHECK_URL " + baseURL + "/owner-check");
    let result;
    while (Date.now() < ownerDeadline) {
      result = await call("/owner-result");
      if (result.passed) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
    assert.ok(
      result?.passed,
      "Owner login window expired without verification",
    );
    report.ownerLogin = result;
    report.originalOwnerPasswordTested = true;
    ownerDeadline = 0;
  } else {
    report.application = await call("/application", "POST");
  }
  report.passed = true;
} finally {
  // Only delete objects/resources created in this invocation. Production names
  // and IDs can never flow into a write or cleanup path.
  const cleanupErrors = [];
  ownerDeadline = 0;
  if (bucketCreated) {
    try {
      assertTarget(name, name);
      if (workerCreated) {
        await upload(false, "cleanup");
        await ready(false);
        await call("/empty", "POST", {});
      }
      await api("/r2/buckets/" + name, "DELETE");
      bucketCreated = false;
    } catch {
      cleanupErrors.push("test R2 bucket");
    }
  }
  if (workerCreated) {
    try {
      assertTarget(name, name);
      await api(scriptPath, "DELETE");
      workerCreated = false;
    } catch {
      cleanupErrors.push("test Worker");
    }
  }
  if (dbId) {
    try {
      assertTarget(name, name);
      const db = await api("/d1/database/" + dbId);
      assert.equal(db.name, name);
      await api("/d1/database/" + dbId, "DELETE");
      dbId = null;
    } catch {
      cleanupErrors.push("test D1 database");
    }
  }
  report.cleanupErrors = cleanupErrors;
  await rm(root, { recursive: true, force: true });
  await mkdir("test-results", { recursive: true });
  await writeFile(
    "test-results/hosted-recovery-summary.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
  if (cleanupErrors.length) process.exitCode = 1;
}
