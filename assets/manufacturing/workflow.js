// Legacy plans only have a name. Once an ID exists it wins even if the
// directory entry has since been renamed, archived or removed.
const key = (name) =>
  String(name ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFKC")
    .toLowerCase();
export function resolveEntry(entries, id, name) {
  if (id) return entries.find((entry) => entry.id === id);
  const target = key(name);
  if (!target) return undefined;
  return entries.find((entry) =>
    [entry.name, ...(entry.aliases ?? [])].some(
      (alias) => key(alias) === target,
    ),
  );
}
// Shop-floor work can start before there is a completion or PO event.
// Read the recorded status and actuals too, including on older work orders.
export function operationStarted(op) {
  return !!(
    op.progress ||
    op.workStarted ||
    op.workStatus === "In progress" ||
    op.minutes != null ||
    op.actualCost != null
  );
}

export function operationStatus(operations, op) {
  if (!op.title?.trim())
    return { bucket: "draft", label: "Draft", action: null };
  const stage = op.progress?.stage;
  if (stage === "completed")
    return { bucket: "completed", label: "Completed", action: null };
  const current = operations.find(
    (step) => step.title?.trim() && step.progress?.stage !== "completed",
  );
  if (current?.id !== op.id)
    return { bucket: "upcoming", label: "Upcoming", action: null };
  if (op.source === "outside") {
    if (stage === "received")
      return { bucket: "ready", label: "Received", action: "complete" };
    if (stage === "ordered")
      return { bucket: "ready", label: "Ordered", action: "receive" };
    return { bucket: "ready", label: "Ready to order", action: "order" };
  }
  return { bucket: "ready", label: "Ready", action: "complete" };
}
