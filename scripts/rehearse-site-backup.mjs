// Offline operator rehearsal. Never connects to Cloudflare or writes live stores.
// Input/extracted data is private: only aggregate verification results are printed.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { checkRecoveryMigration } from "./recovery/migration-check.mjs";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, Log, LogLevel } from "miniflare";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { provisionTestAccount } from "../tests/helpers/accounts.mjs";
const archive = process.argv[2],
  destination = process.argv[3];
if (!archive || !destination)
  throw Error(
    "Usage: node scripts/rehearse-site-backup.mjs ARCHIVE NEW_PRIVATE_DIRECTORY",
  );
const root = resolve(destination);
await mkdir(root, { mode: 0o700 });
const extracted = join(root, "verified");
const verify = spawnSync(
  "python",
  ["scripts/verify-site-backup.py", resolve(archive), "--extract", extracted],
  { encoding: "utf8" },
);
assert.equal(
  verify.status,
  0,
  "Archive verification failed; inspect the private verifier output locally.",
);
const split = spawnSync(
  "python",
  ["tests/helpers/recovery-sql.py", join(extracted, "database.sql")],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
assert.equal(split.status, 0, "Recovery SQL preparation failed.");
const reference = spawnSync(
  "python",
  [
    "-c",
    `import sqlite3,json,pathlib,sys
conn=sqlite3.connect(':memory:');conn.row_factory=sqlite3.Row
conn.executescript(pathlib.Path(sys.argv[1]).read_text())
names=[r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*'")]
value=lambda v:{'blob':list(v)} if isinstance(v,bytes) else v
print(json.dumps({n:[{k:value(v) for k,v in dict(r).items()} for r in conn.execute('SELECT * FROM '+chr(34)+n+chr(34))] for n in names}))`,
    join(extracted, "database.sql"),
  ],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
assert.equal(
  reference.status,
  0,
  "Independent reference reconstruction failed",
);
const expectedTables = JSON.parse(reference.stdout);
const comparableRows = (rows) =>
  rows
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(row)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]) => [
              key,
              value instanceof ArrayBuffer || Array.isArray(value)
                ? { blob: [...new Uint8Array(value)] }
                : value,
            ]),
        ),
      ),
    )
    .sort();
const statements = JSON.parse(split.stdout),
  objects = JSON.parse(await readFile(join(extracted, "objects.json"), "utf8"));
const bundle = await build({
  entryPoints: ["worker.js"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
});
const secret = randomBytes(48).toString("base64url");
const options = {
  modules: true,
  script: bundle.outputFiles[0].text,
  compatibilityDate: "2026-07-30",
  bindings: { admin_password: secret },
  d1Databases: { WORKSHOP_DB: "offline-real-archive" },
  r2Buckets: { PHOTOS: "offline-real-archive" },
  d1Persist: join(root, "d1"),
  r2Persist: join(root, "r2"),
  log: new Log(LogLevel.ERROR),
};
let runtime = new Miniflare(options);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = {
  format: "building-schmidt-offline-rehearsal",
  archiveSha256: hash(await readFile(archive)),
  objects: objects.length,
  foreignKeyErrors: null,
  restoredRows: 0,
  coldRestart: false,
  authenticatedRoutes: {},
  originalOwnerPasswordTested: false,
  hosted: false,
};
try {
  let db = await runtime.getD1Database("WORKSHOP_DB"),
    bucket = await runtime.getR2Bucket("PHOTOS");
  assert.equal(
    (
      await db
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*'",
        )
        .first()
    ).n,
    0,
  );
  assert.equal((await bucket.list()).objects.length, 0);
  await db.batch([
    db.prepare("PRAGMA defer_foreign_keys=ON"),
    ...statements.map((sql) => db.prepare(sql)),
  ]);
  for (const object of objects) {
    const bytes = await readFile(join(extracted, object.localFile));
    const httpMetadata = { ...object.httpMetadata };
    if (httpMetadata.cacheExpiry)
      httpMetadata.cacheExpiry = new Date(httpMetadata.cacheExpiry);
    await bucket.put(object.key, bytes, {
      httpMetadata,
      customMetadata: object.customMetadata,
    });
  }
  await runtime.dispose();
  runtime = new Miniflare(options);
  db = await runtime.getD1Database("WORKSHOP_DB");
  bucket = await runtime.getR2Bucket("PHOTOS");
  report.coldRestart = true;
  const foreign = (await db.prepare("PRAGMA foreign_key_check").all()).results;
  assert.equal(foreign.length, 0);
  report.foreignKeyErrors = 0;
  const tables = (
    await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*'",
      )
      .all()
  ).results;
  report.tables = tables.length;
  assert.ok(
    isDeepStrictEqual(
      tables.map(({ name }) => name).sort(),
      Object.keys(expectedTables).sort(),
    ),
    "Restored table names differ from the verified archive",
  );
  for (const { name } of tables) {
    assert.match(name, /^[a-zA-Z0-9_]+$/);
    report.restoredRows += (
      await db.prepare('SELECT count(*) AS n FROM "' + name + '"').first()
    ).n;
  }
  for (const object of objects) {
    const restored = await bucket.get(object.key);
    assert.ok(restored, "A restored object is missing");
    assert.ok(
      hash(Buffer.from(await restored.arrayBuffer())) ===
        hash(await readFile(join(extracted, object.localFile))),
      "Restored bytes differ",
    );
    assert.ok(
      isDeepStrictEqual(
        JSON.parse(JSON.stringify(restored.httpMetadata)),
        object.httpMetadata,
      ),
      "Object HTTP metadata differs",
    );
    assert.ok(
      isDeepStrictEqual(restored.customMetadata, object.customMetadata),
      "Object custom metadata differs",
    );
  }
  for (const { name } of tables) {
    const actual = (await db.prepare('SELECT * FROM "' + name + '"').all())
      .results;
    assert.ok(
      isDeepStrictEqual(
        comparableRows(actual),
        comparableRows(expectedTables[name]),
      ),
      "A restored table differs from the verified archive",
    );
  }
  report.databaseRowsMatchIndependentReference = true;
  report.objectBytesAndMetadataMatch = true;
  report.migration = await checkRecoveryMigration(db, bucket);
  const restoredProjects = (
    await db
      .prepare(
        `SELECT p.id,p.owner_id FROM engine_projects p WHERE p.restore_job_id IS NULL
         AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`,
      )
      .all()
  ).results;
  report.restoredProjects = restoredProjects.length;
  report.projectStatesReadable = 0;
  report.projectFileDownloads = 0;
  for (const project of restoredProjects) {
    const env = { WORKSHOP_DB: db, PHOTOS: bucket };
    const owner = { id: project.owner_id };
    const response = await handleProjectWorkspace(
      new Request(
        "https://isolated-rehearsal.example.test/api/project-engine/projects/" +
          project.id +
          "/state",
      ),
      env,
      owner,
    );
    assert.equal(response.status, 200, "Restored project domain read failed");
    await response.json();
    report.projectStatesReadable++;
    const files = (
      await db
        .prepare(
          "SELECT id,r2_key,size,sha256 FROM engine_files WHERE project_id=? AND state='ready'",
        )
        .bind(project.id)
        .all()
    ).results;
    for (const file of files) {
      const response = await handleProjectWorkspace(
        new Request(
          "https://isolated-rehearsal.example.test/api/project-engine/projects/" +
            project.id +
            "/files/" +
            file.id,
        ),
        env,
        owner,
      );
      assert.equal(
        response.status,
        200,
        "Restored project file download failed",
      );
      const downloaded = Buffer.from(await response.arrayBuffer());
      const expected = await bucket.get(file.r2_key);
      const checksum = hash(downloaded);
      assert.ok(
        downloaded.length === file.size && checksum === file.sha256,
        "Downloaded project file differs from its recorded size or SHA-256",
      );
      assert.ok(
        expected &&
          checksum === hash(Buffer.from(await expected.arrayBuffer())),
        "Downloaded project file differs from the restored object",
      );
      report.projectFileDownloads++;
    }
  }
  report.projectDomainReadsUseExplicitOwnerContext = true;
  const origin = "https://isolated-rehearsal.example.test";
  assert.equal(
    (await runtime.dispatchFetch(origin + "/api/project-engine/projects"))
      .status,
    401,
  );
  // A fresh synthetic operator exists only in the isolated target. The original
  // account records above are retained byte-for-byte; no owner password is read.
  const login = await provisionTestAccount(
    new Request(origin + "/api/accounts", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({
        action: "register",
        email: "recovery-operator@rehearsal.test",
        password: randomBytes(32).toString("base64url"),
      }),
    }),
    { PHOTOS: bucket, admin_password: secret },
    { role: "admin" },
  );
  const cookie = login.headers.get("set-cookie").split(";")[0];
  for (const path of [
    "/api/project-engine/projects",
    "/api/workshop",
    "/api/lessons-learned",
  ]) {
    const response = await runtime.dispatchFetch(origin + path, {
      headers: { origin, cookie },
    });
    assert.equal(
      response.status,
      200,
      "Restored authenticated read failed: " + path,
    );
    const result = await response.json();
    report.authenticatedRoutes[path] = {
      status: response.status,
      bytes: Buffer.byteLength(JSON.stringify(result)),
    };
  }
  const sqlBefore = await db
    .prepare("SELECT count(*) AS n FROM engine_projects")
    .first();
  const id = crypto.randomUUID();
  const response = await runtime.dispatchFetch(
    origin + "/api/project-engine/projects/" + id,
    {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Isolated recovery write probe",
        expectedRevision: null,
        operationId: crypto.randomUUID(),
      }),
    },
  );
  assert.equal(response.status, 200, "Isolated write probe failed");
  assert.equal(
    (await db.prepare("SELECT count(*) AS n FROM engine_projects").first()).n,
    sqlBefore.n + 1,
  );
  report.independentWrite = true;
  await writeFile(
    join(root, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
  const { archiveSha256, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await runtime.dispose();
}
