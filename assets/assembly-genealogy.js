// The stock ID and source work order were validated at issue time. Follow
// those immutable links even when an item has since been renamed or retired.
const key = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();

function hasLabel(job, term) {
  const equals = (value) => key(value) === term;
  return (
    equals(job.number) ||
    equals(job.partNumber) ||
    equals(job.assembly.build?.masterNumber) ||
    equals(job.trace?.lot) ||
    job.trace?.serials.some(equals) ||
    job.assembly.components.some((row) => equals(row.partNumber)) ||
    job.materialHistory?.some(
      (row) =>
        row.kind === "consume" &&
        (equals(row.lot) ||
          equals(row.certificate) ||
          row.serials?.some(equals)),
    )
  );
}

export function traceAssemblies(workOrders, query) {
  const jobs = workOrders.filter((job) => job.assembly);
  const term = key(query);
  if (!term) return jobs;
  const parents = new Map();
  const matches = new Set();
  const pending = [];
  // A full scan of serial S-1 must exclude S-10. Retain partial lookup when
  // the operator only has part of a label, a name or an inspection note.
  const exact = jobs.some((job) => hasLabel(job, term));
  const found = (values) =>
    values.some((value) =>
      exact ? key(value) === term : key(value).includes(term),
    );
  for (const job of jobs) {
    const { trace } = job;
    let hit = found([
      job.number,
      job.partNumber,
      job.partName,
      job.assembly.build?.masterNumber,
      job.assembly.build?.name,
      job.projectName,
      trace?.lot,
      trace?.firmware,
      trace?.note,
      trace?.by,
      job.createdBy,
    ]);
    for (const component of job.assembly.components)
      hit ||= found([component.partNumber, component.partName]);
    for (const operation of job.operations || []) {
      hit ||= found([operation.title, operation.assignee, operation.vendor]);
      hit ||= operation.progress?.events?.some((event) => found([event.by]));
    }
    for (const row of job.materialHistory || []) {
      if (row.kind !== "consume") continue;
      if (row.sourceWorkOrderId) {
        if (!parents.has(row.sourceWorkOrderId))
          parents.set(row.sourceWorkOrderId, []);
        parents.get(row.sourceWorkOrderId).push(job.id);
      }
      hit ||= found([
        row.lot,
        row.vendor,
        row.certificate,
        row.by,
        ...(row.serials || []),
      ]);
    }
    for (const row of job.assemblyHistory || [])
      hit ||= found([row.kind, row.by, row.note, row.firmware, row.result]);
    if (hit) pending.push(job.id);
    // A specific output serial also appears on its consuming issue. Do
    // not mark parents that used a different serial from this same run.
    else if (found(trace?.serials || [])) matches.add(job.id);
  }
  const visited = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    matches.add(id);
    for (const parent of parents.get(id) || []) pending.push(parent);
  }
  return jobs.filter((job) => matches.has(job.id));
}
