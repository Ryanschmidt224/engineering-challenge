import { renderSoftware, verifyDownloads } from "./software-releases.mjs";
import { softwareAssets } from "./software-assets.mjs";
import { build, transform } from "esbuild";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const pages = [
  "index",
  "departments",
  "project",
  "items",
  "project-signin",
  "website-settings",
  "tasks",
  "inventory",
  "vendor",
  "quotation",
  "workshop",
  "knowledge",
  "calculators",
  "software",
];

// Only content-addressed files go under /static/. Classic scripts shared
// between pages keep a single URL and their original execution order.
async function publish(destination, name, bytes) {
  const id = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
  const prefix = "static/shared/" + id;
  await mkdir(join(destination, prefix), { recursive: true });
  await writeFile(join(destination, prefix, name), bytes);
  return prefix + "/" + name;
}

async function compilePage(page, destination) {
  const file = page + ".html";
  let html = await readFile(file, "utf8");
  if (page === "software") html = await renderSoftware(html);
  const css =
    /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(assets\/[\w-]+\.css)"[^>]*>/gi;
  const sheets = [...html.matchAll(css)].map((match) => match[1]);
  if (sheets.length) {
    // Keep the cascade in source order. Resolve imports relative to the
    // original stylesheets, even though the output lives in a new directory.
    const styles = await build({
      stdin: {
        contents: sheets.map((path) => '@import "./' + path + '";').join("\n"),
        resolveDir: process.cwd(),
        loader: "css",
      },
      bundle: true,
      write: false,
      minify: true,
      target: "es2022",
      logLevel: "error",
    });
    const href = await publish(
      destination,
      page + ".css",
      styles.outputFiles[0].contents,
    );
    const firstStyle = html.search(css);
    html = html.replace(css, (_, path, offset) =>
      offset === firstStyle
        ? '<link rel="stylesheet" href="' + href + '">'
        : "",
    );
  }
  const scripts = /<script\b[^>]*\bsrc="(assets\/[\w-]+\.js)"[^>]*>/gi;
  const paths = new Map();
  const entries = new Set();
  for (const [tag, path] of html.matchAll(scripts)) {
    if (/\btype=["']module["']/.test(tag)) entries.add(path);
    else {
      // Keep recovery independent of the UI bundle. Minifying both shared
      // scripts keeps the startup transfer below its previous size.
      let bytes = await readFile(path);
      if (path === "assets/ui-kit.js" || path === "assets/page-recovery.js")
        bytes = (await transform(bytes, { minify: true, target: "es2022" }))
          .code;
      paths.set(path, await publish(destination, basename(path), bytes));
    }
  }
  if (entries.size) {
    const result = await build({
      entryPoints: [...entries],
      bundle: true,
      format: "esm",
      splitting: true,
      minify: true,
      target: "es2022",
      platform: "browser",
      outdir: join(destination, "static", page),
      entryNames: "[hash]/[name]",
      chunkNames: "chunks/[name]-[hash]",
      metafile: true,
      logLevel: "error",
    });
    const url = (path) => relative(destination, path).split(sep).join("/");
    const preload = new Set();
    function follow(path) {
      for (const edge of result.metafile.outputs[path].imports) {
        if (edge.kind !== "import-statement" || preload.has(edge.path))
          continue;
        preload.add(edge.path);
        follow(edge.path);
      }
    }
    for (const [path, output] of Object.entries(result.metafile.outputs)) {
      if (!entries.has(output.entryPoint)) continue;
      paths.set(output.entryPoint, url(path));
      follow(path);
    }
    // Start shared imports with the main script. Dynamic editors and
    // calculators still load only when the user opens them.
    const links = [...preload].map(
      (path) => '<link rel="modulepreload" href="' + url(path) + '">',
    );
    html = html.replace("</head>", links.join("\n") + "\n</head>");
  }
  html = html.replace(scripts, (tag, path) => {
    if (!paths.has(path)) throw Error("Missing compiled script " + path);
    return tag.replace(path, paths.get(path));
  });
  await writeFile(join(destination, file), html);
}

export async function buildAssets(destination) {
  await mkdir(destination, { recursive: true });
  await verifyDownloads();
  await cp("assets", join(destination, "assets"), { recursive: true });
  await cp("_headers", join(destination, "_headers"));
  // Pages opened before recovery shipped may still ask for the original
  // unminified kit. Keep its content-addressed URL valid over the transition.
  await publish(destination, "ui-kit.js", await readFile("assets/ui-kit.js"));
  const tools = join(destination, "assets/software");
  await mkdir(tools, { recursive: true });
  for (const [name, content] of await softwareAssets())
    await writeFile(join(tools, name), content);
  for (const page of pages) await compilePage(page, destination);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = resolve("dist");
  await rm(destination, { recursive: true, force: true });
  await buildAssets(destination);
}
