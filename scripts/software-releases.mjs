import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const registry = "software/releases.json";
const versions = /^(?:[1-9]\d{0,2}|0)\.\d{2}$/;
const digest = /^[0-9a-f]{64}$/;
const apps = {
  LabelingSchmidt: ["x64.msi"],
  SnippingSchmidt: ["x64.msi", "Portable.zip"],
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const names = (app, version) =>
  apps[app].map((suffix) => app + "_" + version + "_" + suffix);
const current = async () => JSON.parse(await readFile(registry, "utf8"));

export function verifyHistory(history, before = {}) {
  if (!isDeepStrictEqual(Object.keys(history).sort(), Object.keys(apps)))
    throw Error("Missing software history");
  for (const app of Object.keys(apps)) {
    const rows = history[app];
    const saved = before[app] || [];
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      !isDeepStrictEqual(rows.slice(0, saved.length), saved)
    )
      throw Error(
        app + " release history cannot be changed. Append a new release.",
      );
    let last = -1;
    for (const row of rows) {
      const order = Number(row.version?.replace(".", ""));
      if (!versions.test(row.version) || order <= last || !order)
        throw Error(app + " needs a higher version in the form 1.00.");
      last = order;
      if (
        typeof row.changes !== "string" ||
        !row.changes.trim() ||
        row.changes.length > 280 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
      )
        throw Error("Record the release date and what changed for " + app);
      const keys = names(app, row.version);
      if (app === "LabelingSchmidt") keys.push("LabelingSchmidt.html");
      if (
        !digest.test(row.source) ||
        !isDeepStrictEqual(Object.keys(row.files).sort(), keys.sort()) ||
        Object.values(row.files).some((value) => !digest.test(value))
      )
        throw Error(
          app + " requires fingerprints for the exact source and downloads.",
        );
    }
  }
}

// Only the last release is deployable. Prior records contain dates, changes and
// checksums, never another installer's bytes or a copy of a private source ZIP.
export async function verifyDownloads() {
  const history = await current();
  verifyHistory(history);
  const approved = [];
  for (const app of Object.keys(apps)) {
    const release = history[app].at(-1);
    for (const [file, sha] of Object.entries(release.files)) {
      const html = file === "LabelingSchmidt.html";
      const bytes = await readFile(
        (html ? "software/" : "assets/software/") + file,
      );
      if (hash(bytes) !== sha)
        throw Error(file + " has changed. Record a new software version.");
      if (
        html &&
        !bytes.includes("<title>" + app + " " + release.version + " ·")
      )
        throw Error("Update the editor title to match the release.");
      if (!html) approved.push(file);
    }
  }
  if (
    !isDeepStrictEqual(
      (await readdir("assets/software")).sort(),
      approved.sort(),
    )
  )
    throw Error(
      "Only current downloads may appear in assets/software. Move private masters outside the repository.",
    );
  return approved;
}

export async function renderSoftware(html) {
  const history = await current();
  return html.replace(
    /\{\{(\w+)\.(version|source|changes)\}\}/g,
    (_, app, key) => {
      const value = history[app].at(-1)[key];
      return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    },
  );
}

// Read the master in place. Only its fingerprint enters the public repository.
async function record([app, version, path, changes]) {
  if (!Object.hasOwn(apps, app) || !versions.test(version) || !path || !changes)
    throw Error(
      'Use npm run release:software -- App 1.00 /private/App_1.00_Source.zip "What changed"',
    );
  const history = await current();
  if (basename(path) !== app + "_" + version + "_Source.zip")
    throw Error("Use the matching versioned source ZIP.");
  const source = await readFile(path);
  if (source.length > 20 * 1024 * 1024 || source.readUInt32LE(0) !== 0x04034b50)
    throw Error("Use a private source ZIP of at most 20 MB.");
  const files = {};
  for (const file of names(app, version)) {
    const bytes = await readFile("assets/software/" + file);
    const signature = file.endsWith(".msi") ? "d0cf11e0a1b11ae1" : "504b0304";
    if (
      !bytes
        .subarray(0, signature.length / 2)
        .equals(Buffer.from(signature, "hex"))
    )
      throw Error("Check the format of " + file);
    files[file] = hash(bytes);
  }
  if (app === "LabelingSchmidt")
    files["LabelingSchmidt.html"] = hash(
      await readFile("software/LabelingSchmidt.html"),
    );
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Phoenix",
  }).format(new Date());
  const next = {
    ...history,
    [app]: [
      ...(history[app] || []),
      { version, date, changes, source: hash(source), files },
    ],
  };
  verifyHistory(next, history);
  await writeFile(registry + ".tmp", JSON.stringify(next, null, 2) + "\n");
  await rename(registry + ".tmp", registry);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await record(process.argv.slice(2));
