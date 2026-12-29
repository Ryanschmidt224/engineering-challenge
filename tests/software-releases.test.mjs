import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  renderSoftware,
  verifyDownloads,
  verifyHistory,
} from "../scripts/software-releases.mjs";

const path = "software/releases.json";
const history = JSON.parse(await readFile(path, "utf8"));

async function released() {
  // Compare against the actual target branch on shallow PR checkouts. Comparing
  // only the submitted rows cannot detect someone editing the last row in place.
  let base = "HEAD";
  if (
    process.env.GITHUB_ACTIONS &&
    process.env.GITHUB_EVENT_NAME === "pull_request"
  ) {
    const event = JSON.parse(
      await readFile(process.env.GITHUB_EVENT_PATH, "utf8"),
    );
    base = event.pull_request.base.sha;
    assert.match(base, /^[a-f0-9]{40}$/);
    if (spawnSync("git", ["cat-file", "-e", base + "^{commit}"]).status !== 0)
      execFileSync("git", [
        "fetch",
        "--quiet",
        "--no-tags",
        "--depth=1",
        "origin",
        base,
      ]);
  } else if (spawnSync("git", ["rev-parse", "--verify", "HEAD"]).status !== 0)
    return {};
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  if (!git("ls-tree", "--name-only", base, "--", path).trim()) return {};
  return JSON.parse(git("show", base + ":" + path));
}

test("software revision log is append-only and the site ships only the latest verified files", async () => {
  verifyHistory(history, await released());
  const files = await verifyDownloads();
  const html = await renderSoftware(await readFile("software.html", "utf8"));
  assert(!html.includes("{{"));
  for (const file of files)
    assert(html.includes('href="/assets/software/' + file + '"'));
  assert(!html.includes("_Source.zip"));
  for (const [name, rows] of Object.entries(history)) {
    const row = rows.at(-1);
    assert(html.includes(name + " <span>" + row.version + "</span>"));
    assert(html.includes('data-sha256="' + row.source + '"'));
    for (const older of rows.slice(0, -1))
      assert(!html.includes(name + "_" + older.version + "_"));
  }
});

test("software release checks reject revision reuse, downgrades, missing notes and changed history", () => {
  const edited = structuredClone(history);
  edited.LabelingSchmidt[0].changes = "Different release";
  assert.throws(
    () => verifyHistory(edited, history),
    /history cannot be changed/,
  );
  const next = structuredClone(history);
  const rows = next.LabelingSchmidt;
  rows.push(structuredClone(rows.at(-1)));
  assert.throws(() => verifyHistory(next, history), /higher version/);
  rows.at(-1).version = "0.99";
  assert.throws(() => verifyHistory(next, history), /higher version/);
  rows.pop();
  rows.at(-1).changes = "  ";
  assert.throws(() => verifyHistory(next), /what changed/);
});
