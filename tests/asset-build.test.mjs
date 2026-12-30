import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildAssets } from "../scripts/build-assets.mjs";

test("the deployment ships compiled modules, lazy tools and protected static assets only", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "bs-web-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  await buildAssets(out);
  const { initialGzipBytes, projectWithEditorGzipBytes } = JSON.parse(
    await readFile("scripts/js-baseline.json", "utf8"),
  );
  // Count each network resource once, compressed independently. Do not
  // count on-demand calculators and editors against the page that links them.
  const compressed = async (path) =>
    gzipSync(await readFile(join(out, path))).length;
  function checkTransfer(label, bytes, limit) {
    const message = label + " JS gzip bytes " + bytes + " / " + limit;
    t.diagnostic(message);
    assert.ok(Number.isSafeInteger(limit) && bytes <= limit, message);
  }
  let projectShell;
  const files = await readdir(out);
  assert.deepEqual(
    files.sort(),
    [
      "assets",
      "static",
      "_headers",
      "index.html",
      "departments.html",
      "project.html",
      "items.html",
      "project-signin.html",
      "website-settings.html",
      "tasks.html",
      "inventory.html",
      "vendor.html",
      "quotation.html",
      "calculators.html",
      "knowledge.html",
      "software.html",
      "workshop.html",
    ].sort(),
  );
  assert.equal(
    await readFile(join(out, "_headers"), "utf8"),
    await readFile("_headers", "utf8"),
  );
  for (const page of files.filter((file) => file.endsWith(".html"))) {
    const html = await readFile(join(out, page), "utf8");
    const links = [
      ...html.matchAll(
        /<(?:script|link)\b[^>]*?(?:src|href)="((?:assets|static)\/[^"]+)"/g,
      ),
    ];
    if (page !== "index.html") {
      assert.equal(
        links.filter(([tag]) => tag.includes('rel="stylesheet"')).length,
        1,
        page,
      );
      assert.ok(
        links.some(([tag]) => tag.includes('type="module"')),
        page,
      );
    }
    const scripts = new Set(
      links.map(([, path]) => path).filter((p) => p.endsWith(".js")),
    );
    let bytes = 0;
    for (const script of scripts) bytes += await compressed(script);
    checkTransfer(page, bytes, initialGzipBytes[page.slice(0, -5)]);
    if (page === "project.html") projectShell = bytes;
    for (const [tag, path] of links) {
      assert.match(
        path,
        /^static\/(?:shared\/[a-f0-9]{20}\/|[\w-]+\/(?:[A-Z0-9]{8}\/|chunks\/[\w-]+-[A-Z0-9]{8}\.js$))/,
        tag,
      );
      if (tag.includes('type="module"'))
        assert.ok(path.startsWith("static/" + page.slice(0, -5) + "/"), tag);
      assert.ok((await stat(join(out, path))).isFile());
    }
  }
  const project = await readdir(join(out, "static/project"), {
    recursive: true,
  });
  const scripts = project.filter((name) => name.endsWith(".js"));
  const editor = scripts.find((name) => name.includes("project-views-"));
  const directory = scripts.find((name) => name.endsWith("project-page.js"));
  const optional = [
    "assembly-config-editor-",
    "cad-model-history-",
    "part-sidebar-",
  ].map((prefix) => {
    const file = scripts.find((name) => name.includes(prefix));
    assert.ok(file, "expected a separate editor chunk for " + prefix);
    return file;
  });
  assert.ok(editor && directory);
  checkTransfer(
    "Project with editor",
    projectShell + (await compressed("static/project/" + editor)),
    projectWithEditorGzipBytes,
  );
  const shell = await readFile(join(out, "project.html"), "utf8");
  assert.ok(!shell.includes("project-views-"));
  // Optional editor controls and part navigation must stay out of the initial editor transfer.
  const editorSource = await readFile(
    join(out, "static/project", editor),
    "utf8",
  );
  for (const chunk of optional) {
    const name = chunk.split("/").pop();
    assert.ok(!shell.includes(name), "editor must not preload " + name);
    assert.ok(
      editorSource.includes('import("./' + name + '")'),
      "dynamically import " + name,
    );
  }
  let initialBytes = 0;
  for (const script of scripts) {
    if (script === editor || optional.includes(script)) continue;
    assert.ok(shell.includes(script), "preload shared imports " + script);
    initialBytes += (await stat(join(out, "static/project", script))).size;
  }
  assert.ok(scripts.filter((s) => !optional.includes(s)).length <= 6);
  assert.ok(
    initialBytes < 160 * 1024,
    "keep the editor out of the project list",
  );
  const tools = await readdir(join(out, "static/calculators/chunks"));
  assert.ok(tools.some((name) => name.startsWith("sheet-metal-reference-")));
  assert.ok(tools.some((name) => name.startsWith("bolts-threads-")));
});
