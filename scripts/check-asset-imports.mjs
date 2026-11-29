import { readdir, readFile } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

// esbuild parses JavaScript imports, including literal dynamic imports; filenames
// with queries/fragments are distinct module identities even when bytes match.
export async function checkAssetImports(root = process.cwd()) {
  root = resolve(root);
  const assetDir = resolve(root, "assets");
  const entries = (await readdir(assetDir, { recursive: true }))
    .filter((file) => file.endsWith(".js"))
    .map((file) => resolve(assetDir, file));
  const graph = await build({
    absWorkingDir: root,
    entryPoints: entries,
    outdir: "unused-asset-check",
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    logLevel: "silent",
  });
  const imported = new Set();
  const failures = [];
  for (const [path, input] of Object.entries(graph.metafile.inputs)) {
    if (/[?#]/.test(path)) failures.push("Noncanonical module URL: " + path);
    for (const edge of input.imports) {
      imported.add(edge.path);
      if (edge.external) failures.push("External browser import: " + edge.path);
    }
  }
  for (const name of (await readdir(root)).filter((n) => n.endsWith(".html"))) {
    const html = await readFile(resolve(root, name), "utf8");
    for (const match of html.matchAll(/<(script|link)\b([^>]+)>/gi)) {
      const url = match[2].match(/\b(?:src|href)=["']([^"']+)["']/)?.[1];
      if (!url || !/^(?:\.\/|\/)?assets\//.test(url)) continue;
      if (/[?#]/.test(url)) failures.push(name + ": noncanonical asset " + url);
      const path = relative(root, resolve(root, url.replace(/^\//, "")));
      if (
        match[1].toLowerCase() === "script" &&
        !/\btype=["']module["']/.test(match[2]) &&
        imported.has(path)
      )
        failures.push(
          name + ": script runs as both classic and module: " + path,
        );
    }
  }
  if (failures.length) throw Error([...new Set(failures)].join("\n"));
  return Object.keys(graph.metafile.inputs).length;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  console.log(
    "Canonical asset URLs checked: " +
      (await checkAssetImports()) +
      " modules; 0 versioned imports; 0 double-loaded modules.",
  );
}
