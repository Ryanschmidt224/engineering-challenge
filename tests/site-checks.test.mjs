import test from "node:test";
import assert from "node:assert/strict";
import { plan, related } from "../scripts/site-checks.mjs";

test("small edits use quick checks unless the full suite is requested", () => {
  const tiny = "2\t1\tsoftware.html\0-\t-\tassets/software/a.zip\0";
  assert.equal(plan(tiny).mode, "quick");
  assert.equal(plan(tiny, true).mode, "full");
  assert.equal(plan("").mode, "full");
  assert.equal(plan("100\t150\tfile\0").mode, "quick");
  assert.equal(plan("100\t151\tfile\0").mode, "full");
  assert.equal(plan("1\t0\tx\0".repeat(8)).mode, "quick");
  assert.equal(plan("1\t0\tx\0".repeat(9)).mode, "full");
  assert.equal(plan("1\t0\tfile\nwith\ttab\0").paths.length, 1);
  assert.throws(() => plan("malformed"));
});

test("quick checks include download tests and affected test files", () => {
  assert(related([], true).includes("tests/browser-software.spec.mjs"));
  assert(related([], false).includes("tests/software-releases.test.mjs"));
  assert(
    related(["assets/software.css"], true).includes(
      "tests/browser-site-sections.spec.mjs",
    ),
  );
  assert(
    related(["tests/browser-quotation.spec.mjs"], true).includes(
      "tests/browser-quotation.spec.mjs",
    ),
  );
  assert(
    related(["tests/software-source-delete.test.mjs"], false).includes(
      "tests/software-source-delete.test.mjs",
    ),
  );
});
