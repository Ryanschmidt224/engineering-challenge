import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFile, readdir, rename, writeFile, unlink } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const registry = "software/releases.json";
const versions = /^(?:[1-9]\d{0,2}|0)\.\d{2}$/;
const digest = /^[0-9a-f]{64}$/;
const apps = {
  LabelingSchmidt: ["x64.msi"],
  SnippingSchmidt: ["x64.msi", "Portable.zip"],
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Keep the original ledger key and published filenames intact across the rename.
const stem = (app) => (app === "SnippingSchmidt" ? "SimpleSnip" : app);
function names(app, version) {
  const prefix =
    app === "SnippingSchmidt" && version === "1.50" ? app : stem(app);
  return apps[app].map((suffix) => prefix + "_" + version + "_" + suffix);
}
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
async function record(args) {
  // A packaged release supplies one versioned master. The same version drives
  // both public filenames and the ledger, so they cannot drift independently.
  const importing = args.length === 1;
  const path = importing ? args[0] : args[2];
  const version = importing
    ? /^SimpleSnip_(\d+\.\d{2})_Source\.zip$/.exec(basename(path))?.[1]
    : args[1];
  const app = importing ? "SnippingSchmidt" : args[0];
  if (
    (!importing && (args.length !== 4 || app !== "LabelingSchmidt")) ||
    !versions.test(version) ||
    !path
  )
    throw Error(
      "Pass the SimpleSnip versioned source ZIP or the LabelingSchmidt version, source and notes.",
    );
  const history = await current();
  if (basename(path) !== stem(app) + "_" + version + "_Source.zip")
    throw Error("Use the matching versioned source ZIP.");
  const source = await readFile(path);
  if (
    source.length < 4 ||
    source.length > 20 * 1024 * 1024 ||
    source.readUInt32LE(0) !== 0x04034b50
  )
    throw Error("Use a private source ZIP of at most 20 MB.");
  const bundle = importing
    ? JSON.parse(
        execFileSync(
          "python3",
          [
            fileURLToPath(new URL("./simple-snip-package.py", import.meta.url)),
            version,
          ],
          { input: source, maxBuffer: 70 * 1024 * 1024, encoding: "utf8" },
        ),
      )
    : null;
  const changes = importing ? bundle.changes : args[3];
  const files = {};
  const incoming = new Map();
  for (const file of names(app, version)) {
    const bytes = importing
      ? Buffer.from(bundle[file.split("_").at(-1)], "base64")
      : await readFile(join("assets/software", file));
    const signature = file.endsWith(".msi") ? "d0cf11e0a1b11ae1" : "504b0304";
    if (
      !bytes
        .subarray(0, signature.length / 2)
        .equals(Buffer.from(signature, "hex"))
    )
      throw Error("Check the format of " + file);
    files[file] = hash(bytes);
    if (importing) incoming.set(file, bytes);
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
  if (importing) {
    // Refuse to replace an edited installation. Copy only known public files,
    // never a source archive or another variant from the staging directory.
    await verifyDownloads();
  }
  await writeFile(registry + ".tmp", JSON.stringify(next, null, 2) + "\n", {
    flag: "wx",
  });
  const created = [];
  const retired = new Map();
  try {
    for (const [file, bytes] of incoming) {
      const target = join("assets/software", file);
      await writeFile(target, bytes, { flag: "wx" });
      created.push(target);
    }
    if (importing) {
      for (const file of names(app, history[app].at(-1).version)) {
        const target = join("assets/software", file);
        const bytes = await readFile(target);
        await unlink(target);
        retired.set(target, bytes);
      }
    }
    await rename(registry + ".tmp", registry);
  } catch (error) {
    for (const [target, bytes] of retired)
      await writeFile(target, bytes, { flag: "wx" });
    for (const target of created) await unlink(target);
    await unlink(registry + ".tmp");
    throw error;
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await record(process.argv.slice(2));
