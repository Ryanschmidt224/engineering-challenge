import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const pages = [
  "index",
  "project",
  "items",
  "project-signin",
  "website-settings",
  "tasks",
  "inventory",
  "vendor",
  "workshop",
  "knowledge",
  "calculators",
];

// Bundle each page independently. Its module scripts share dependencies, while
// dynamic imports (e.g. individual calculators) stay separate until selected.
// Preserve classic script order and the source URLs used by already-open tabs.
export async function buildAssets(destination) {
  await mkdir(destination, { recursive: true });
  await cp("assets", join(destination, "assets"), { recursive: true });
  await cp("_headers", join(destination, "_headers"));
  for (const page of pages) {
    const file = page + ".html";
    const source = await readFile(file, "utf8");
    const entries = new Set();
    const prefix = "assets/compiled/" + page;
    const html = source.replace(/<script\b[^>]*>/gi, (tag) => {
      if (!/\btype=["']module["']/.test(tag)) return tag;
      return tag.replace(/\bsrc=["']assets\/([\w-]+\.js)["']/, (_, name) => {
        entries.add("assets/" + name);
        return 'src="' + prefix + "/" + name + '"';
      });
    });
    if (entries.size)
      await build({
        entryPoints: [...entries],
        bundle: true,
        format: "esm",
        splitting: true,
        minify: true,
        target: "es2022",
        platform: "browser",
        outdir: join(destination, prefix),
        chunkNames: "chunks/[name]-[hash]",
        logLevel: "error",
      });
    await writeFile(join(destination, file), html);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = resolve("dist");
  await rm(destination, { recursive: true, force: true });
  await buildAssets(destination);
}
