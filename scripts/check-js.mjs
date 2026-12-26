import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] || ".";
const { legacy, dataModules, moduleReviews } = JSON.parse(
  readFileSync(join(root, "scripts/js-baseline.json"), "utf8"),
);
const failures = [];
const documented = (value) =>
  typeof value === "string" && value.trim().length > 0;

for (const directory of ["assets", "functions"]) {
  for (const entry of readdirSync(join(root, directory), { recursive: true })) {
    if (!entry.endsWith(".js")) continue;
    const path = directory + "/" + entry.replaceAll("\\", "/");
    const bytes = statSync(join(root, path)).size;
    const label = path + " (" + bytes + " bytes)";
    if (Object.hasOwn(legacy, path)) {
      if (bytes > legacy[path])
        failures.push(label + " exceeds its legacy limit of " + legacy[path]);
      continue;
    }
    // Formatting and explanatory comments also count as source bytes.
    // Start with a warning so small edits never force an arbitrary split.
    if (dataModules[path] || bytes < 40000) continue;
    if (bytes < 60000) {
      console.warn(label + " — review responsibilities before expanding.");
      continue;
    }
    // A review applies only to this file, up to the documented byte count.
    const review = moduleReviews[path];
    if (
      !Number.isSafeInteger(review?.maxBytes) ||
      review.maxBytes < bytes ||
      !documented(review.reason)
    ) {
      failures.push(
        label + " — split or record maxBytes and a reason in moduleReviews.",
      );
    } else if (bytes > 80000 && !documented(review.ownerApproval)) {
      // The reviewer verifies the approval. CI can only check its presence.
      failures.push(
        label + " — over 80,000 bytes requires explicit ownerApproval.",
      );
    } else {
      console.log(label + " — " + review.reason);
    }
  }
}
if (failures.length) throw Error(failures.join("\n"));
console.log("JavaScript module reviews and legacy size checks passed.");
