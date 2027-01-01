import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    const title = name === "SnippingSchmidt" ? "Simple Snip" : name;
    const product = title.replaceAll(" ", "");
    assert(html.includes(title + " <span>" + row.version + "</span>"));
    assert(
      html.includes(
        'data-master-for="' + product + '" data-version="' + row.version + '"',
      ),
    );
    assert(html.includes('data-sha256="' + row.source + '"'));
    for (const older of rows.slice(0, -1))
      for (const file of Object.keys(older.files))
        if (file !== "LabelingSchmidt.html") assert(!html.includes(file));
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

test("one Simple Snip master replaces a complete release and rejects partial or repeated imports", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "software-import-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, "site");
  const downloads = join(target, "assets/software");
  await cp("software", join(target, "software"), { recursive: true });
  await cp("assets/software", downloads, { recursive: true });
  const before = structuredClone(history);
  const release = before.SnippingSchmidt.pop();
  const previous = before.SnippingSchmidt.at(-1);
  // Recreate a prior installation without retaining obsolete installers in Git.
  const stub = Buffer.from("old download");
  for (const file of Object.keys(previous.files)) {
    previous.files[file] = createHash("sha256").update(stub).digest("hex");
    await writeFile(join(downloads, file), stub);
  }
  for (const file of Object.keys(release.files))
    await rm(join(downloads, file));
  const ledger = join(target, path);
  await writeFile(ledger, JSON.stringify(before));
  const master = join(root, "SimpleSnip_" + release.version + "_Source.zip");
  const pack = (partial) =>
    execFileSync("python3", [
      "-c",
      `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    z.writestr("SimpleSnip/src/SimpleSnip/SimpleSnip.csproj", "<Project><Version>" + sys.argv[2] + ".0</Version></Project>")
    z.writestr("SimpleSnip/Changes.txt", "Test <release>")
    z.writestr("private.txt", "do not publish")
    for name in sys.argv[3:]:
        z.write("assets/software/" + name, "SimpleSnip/website/" + name)
`,
      master,
      release.version,
      ...Object.keys(release.files).slice(partial ? 1 : 0),
    ]);
  const run = () =>
    spawnSync(
      process.execPath,
      [resolve("scripts/software-releases.mjs"), master],
      { cwd: target, encoding: "utf8" },
    );
  const old = await readdir(downloads);
  pack(true);
  assert.notEqual(run().status, 0);
  assert.deepEqual(await readdir(downloads), old);
  assert.deepEqual(JSON.parse(await readFile(ledger)), before);
  pack(false);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const saved = JSON.parse(await readFile(ledger));
  verifyHistory(saved, before);
  assert.deepEqual(saved.SnippingSchmidt.at(-1).files, release.files);
  assert.equal(saved.SnippingSchmidt.at(-1).changes, "Test <release>");
  assert.equal(
    saved.SnippingSchmidt.at(-1).source,
    createHash("sha256")
      .update(await readFile(master))
      .digest("hex"),
  );
  assert.deepEqual(
    (await readdir(downloads)).sort(),
    (await readdir("assets/software")).sort(),
  );
  assert.match(run().stderr, /higher version/);
  assert.deepEqual(JSON.parse(await readFile(ledger)), saved);
});
