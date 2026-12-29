import { readFile } from "node:fs/promises";

// The downloadable editor must run from disk. Split that same source into
// external JavaScript and markup for the site's self-only script policy.
export async function softwareAssets() {
  const file = await readFile("software/LabelingSchmidt.html", "utf8");
  const parts = file.split(/<script>([\s\S]*?)<\/script>/);
  if (parts.length !== 3 || !parts[1].trim())
    throw new Error("Expected one standalone LabelingSchmidt script");
  const [head, script, tail] = parts;
  const online = head.replace(
    "script-src 'unsafe-inline'",
    "script-src 'self'",
  );
  if (online === head) throw new Error("Unexpected editor script policy");
  return new Map([
    [
      "labeling-schmidt.html",
      online + '<script src="labeling-schmidt.js"></script>' + tail,
    ],
    ["labeling-schmidt.js", script],
    ["LabelingSchmidt.html", file],
  ]);
}
