import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

// Check local Markdown destinations, including images, without network access.
// Anchors and external links are outside this file-existence check.
const root = process.cwd();
const files = [
  ...readdirSync(".").filter((file) => file.endsWith(".md")),
  ...["docs", "windows"].flatMap((dir) =>
    readdirSync(dir, { recursive: true })
      .filter((file) => file.endsWith(".md"))
      .map((file) => join(dir, file)),
  ),
];

let total = 0;
for (const file of files) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  let fence;
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    for (const match of line.matchAll(/\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)) {
      const target = (match[1] || match[2]).split(/[?#]/)[0];
      if (!target || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target)) continue;
      const path = target.startsWith("/")
        ? resolve(root, "." + decodeURIComponent(target))
        : resolve(dirname(file), decodeURIComponent(target));
      const local = relative(root, path);
      total++;
      if (local === ".." || local.startsWith(".." + sep) || !existsSync(path)) {
        console.error(file + ":" + (index + 1) + " missing " + target);
        process.exitCode = 1;
      }
    }
  }
}
console.log(
  "Checked " + total + " relative links in " + files.length + " documents.",
);
