// The same calculation drives the route editor, released work and quotes.
// Only a deliberate operation override should survive a change in job priority.
export const priorityLabels = {
  standard: "Standard",
  p1: "Priority 1",
  p2: "Priority 2",
  filler: "Filler",
};

export function normalizePriority(value) {
  if (typeof value !== "string" || !Object.hasOwn(priorityLabels, value))
    throw Error("Choose Standard, Priority 1, Priority 2 or Filler.");
  return value;
}

export function normalizeTiming(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid operation lead times.");
  const timing = {};
  for (const key of Object.keys(priorityLabels)) {
    const days = value[key];
    if (days === undefined) continue;
    if (!Number.isInteger(days) || days < 0 || days > 3650)
      throw Error("Lead time must be 0 to 3,650 whole workdays.");
    timing[key] = days;
  }
  for (const key of ["p1Fee", "p2Fee"]) {
    const fee = value[key];
    if (fee === undefined) continue;
    if (
      !Number.isFinite(fee) ||
      fee < 0 ||
      fee > 1e7 ||
      Math.round(fee * 100) / 100 !== fee
    )
      throw Error(
        "Enter an expedite fee from $0 to $10,000,000 in dollars and cents.",
      );
    timing[key] = fee;
  }
  return timing;
}

export function timingDefaults(op) {
  return /^heat[ -]?treat(?:ment|ing)?$/i.test(op.title?.trim())
    ? { standard: 15, p1: 3, p2: 9 }
    : {};
}

export function operationLeadTime(op, quantity, priority = "standard") {
  priority = normalizePriority(op.priority ?? priority);
  const outside = op.source === "outside";
  const timing = { ...timingDefaults(op), ...op.timing };
  const rush = priority === "p1" || priority === "p2";
  const fallback = rush && timing[priority] == null;
  const queue = timing[fallback ? "standard" : priority];
  // A batch incurs setup and expedite fees just once. Machine and operator
  // minutes overlap within a cycle, so the longer one controls throughput.
  const minutes = outside
    ? 0
    : (op.setup ?? 0) + Math.max(op.machine ?? 0, op.labor ?? 0) * quantity;
  const fee = rush && !fallback ? (timing[priority + "Fee"] ?? null) : 0;
  let days = null,
    reason = "";
  if (priority === "filler" && queue == null)
    reason = "Filler capacity unconfirmed";
  else if (outside && queue == null) reason = "Missing vendor lead time";
  else if (queue == null && !minutes) reason = "Missing operation time";
  else {
    days = (queue ?? 0) + Math.ceil(minutes / 480);
    if (fallback) reason = "Expedite time unavailable, using Standard";
  }
  return { days, fee, priority, queue: queue ?? 0, minutes, reason };
}
