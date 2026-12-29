// The production sign-off supersedes pre-acceptance rework. Later inspections
// and functional tests are independent checks. Passing one cannot clear the
// other's failure. Free-form service and firmware notes never release stock.
export function qualityHeld(job, serial = "") {
  const failures = new Set();
  for (const event of job.assemblyHistory || []) {
    if (event.serial && event.serial !== serial) continue;
    if (!["inspection", "test"].includes(event.kind)) continue;
    if (
      event.beforeAcceptance ||
      (!event.disposition && event.at < job.completedAt)
    )
      continue;
    const result = (event.disposition || event.result || "")
      .trim()
      .toLowerCase();
    if (["fail", "failed", "hold"].includes(result)) failures.add(event.kind);
    if (["pass", "passed"].includes(result)) failures.delete(event.kind);
  }
  return failures.size > 0;
}
