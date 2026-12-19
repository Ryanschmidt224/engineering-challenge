import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAssets } from "../scripts/build-assets.mjs";

test("the deployment ships compiled modules, lazy tools and protected static assets only", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "bs-web-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  await buildAssets(out);
  const files = await readdir(out);
  assert.deepEqual(
    files.sort(),
    [
      "assets",
      "_headers",
      "index.html",
      "project.html",
      "items.html",
      "project-signin.html",
      "website-settings.html",
      "tasks.html",
      "inventory.html",
      "vendor.html",
      "calculators.html",
      "knowledge.html",
      "workshop.html",
    ].sort(),
  );
  assert.equal(
    await readFile(join(out, "_headers"), "utf8"),
    await readFile("_headers", "utf8"),
  );
  for (const page of files.filter((file) => file.endsWith(".html"))) {
    const html = await readFile(join(out, page), "utf8");
    for (const [tag, path] of html.matchAll(
      /<(?:script|link)\b[^>]*?(?:src|href)="(assets\/[^"]+)"/g,
    )) {
      if (tag.includes('type="module"'))
        assert.ok(
          path.startsWith("assets/compiled/" + page.slice(0, -5) + "/"),
          tag,
        );
      assert.ok((await stat(join(out, path))).isFile());
    }
  }
  const project = await readdir(join(out, "assets/compiled/project"), {
    recursive: true,
  });
  assert.ok(project.includes("project-page.js"));
  assert.ok(project.filter((name) => name.endsWith(".js")).length <= 4);
  const tools = await readdir(join(out, "assets/compiled/calculators/chunks"));
  assert.ok(tools.some((name) => name.startsWith("sheet-metal-reference-")));
  assert.ok(tools.some((name) => name.startsWith("bolts-threads-")));
});
