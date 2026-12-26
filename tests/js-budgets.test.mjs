import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bs-js-budgets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ["scripts", "assets", "functions/api"])
    mkdirSync(join(root, folder), { recursive: true });
  return (path, bytes, moduleReviews = {}) => {
    const baseline = {
      legacy: { "assets/old.js": 10 },
      dataModules: { "functions/api/seed.js": "Seed data" },
      moduleReviews,
    };
    writeFileSync(
      join(root, "scripts/js-baseline.json"),
      JSON.stringify(baseline),
    );
    if (bytes === null) rmSync(join(root, path));
    else writeFileSync(join(root, path), "x".repeat(bytes));
    return spawnSync(process.execPath, ["scripts/check-js.mjs", root], {
      encoding: "utf8",
    });
  };
}

test("JS budgets preserve legacy limits and declarative data exclusions", (t) => {
  const run = fixture(t);
  const file = "assets/old.js";
  assert.equal(run(file, 10).status, 0);
  assert.match(run(file, 11).stderr, /legacy limit/);
  assert.equal(run(file, 1).status, 0);
  assert.equal(run(file, null).status, 0);
  assert.equal(run("functions/api/seed.js", 100000).status, 0);
});

test("module size warnings escalate to scoped reviews and owner approval", (t) => {
  const run = fixture(t);
  const file = "functions/api/editor.js";
  assert.equal(run(file, 39999).stderr, "");
  for (const bytes of [40000, 59999]) {
    const warning = run(file, bytes);
    assert.equal(warning.status, 0);
    assert.match(warning.stderr, /review responsibilities/);
  }
  assert.notEqual(run(file, 60000).status, 0);
  const review = { maxBytes: 80000, reason: "    " };
  const reviews = { [file]: review };
  assert.notEqual(run(file, 60000, reviews).status, 0);
  review.reason = "One cohesive transition";
  assert.equal(run(file, 80000, reviews).status, 0);
  assert.notEqual(run(file, 80001, reviews).status, 0);
  review.maxBytes = 80001;
  assert.match(run(file, 80001, reviews).stderr, /ownerApproval/);
  review.ownerApproval = "Recorded decision in the release review";
  assert.equal(run(file, 80001, reviews).status, 0);
  assert.notEqual(run(file, 80002, reviews).status, 0);
});
