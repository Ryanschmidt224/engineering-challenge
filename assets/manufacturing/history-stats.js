// Empty time and cost fields mean "not recorded". Counting them as zero
// would understate a job's cost and mislead the next estimate.
export function historyStats(job) {
  const fields = [];
  const date = job.completedAt || job.cancelledAt;
  if (date) fields.push(new Date(date).toLocaleDateString());
  if (job.good != null)
    fields.push(job.good + " of " + job.quantity + " accepted");
  for (const key of ["minutes", "actualCost"]) {
    const values = job.operations.map((op) => op[key]).filter(Number.isFinite);
    if (!values.length) continue;
    const total = values.reduce((sum, n) => sum + n, 0);
    const amount =
      key === "minutes"
        ? Number(total.toFixed(2)) + " min"
        : "$" + total.toFixed(2);
    fields.push(
      amount + (values.length === job.operations.length ? "" : " (partial)"),
    );
  }
  return fields;
}

export const historyStatsText = (job) => historyStats(job).join(" · ");
