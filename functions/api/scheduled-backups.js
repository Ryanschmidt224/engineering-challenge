import { archiveClosedOrders } from "./work-order-archive.js";
import { automaticSiteBackup } from "./site-auto-backups.js";
import { runScheduledProjectBackups } from "./automatic-backup-status.js";
export async function runNightlyBackups(env, date) {
  const results = [],
    failures = [];
  // Whole-site coverage runs first. Project-only checks still run if it fails.
  for (const [scope, work] of [
    ["whole-site", automaticSiteBackup],
    ["projects", runScheduledProjectBackups],
  ]) {
    try {
      results.push({ scope, ...(await work(env, date)) });
    } catch (error) {
      console.error("Nightly backup scope failed", scope, error);
      failures.push(error);
    }
  }
  // Compact completed months only after a verified whole-site snapshot.
  // The old copy is recoverable even if the new archive cannot be written.
  if (
    results.some(
      (result) => result.scope === "whole-site" && result.state === "saved",
    )
  ) {
    try {
      const count = await archiveClosedOrders(env, date);
      if (count) results.push({ scope: "work-order-history", count });
    } catch (error) {
      console.error(
        "Could not verify the work order archive. Retrying on the next scheduled run.",
      );
      failures.push(error);
    }
  }
  console.log(
    "Building Schmidt scheduled backup result",
    JSON.stringify(results),
  );
  if (failures.length)
    throw new AggregateError(
      failures,
      "One or more nightly backup scopes failed.",
    );
  return results;
}
