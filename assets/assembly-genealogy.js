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

export function traceAssemblies(workOrders, query, matchedSerials = new Map()) {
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
        parents.get(row.sourceWorkOrderId).push({ job, row });
      }
      const labels = row.serials?.filter((value) => found([value]));
      if (labels?.length) followIssue(job, row, labels);
      hit ||= found([row.lot, row.vendor, row.certificate, row.by]);
    }
    for (const row of job.assemblyHistory || [])
      hit ||= found([row.kind, row.by, row.note, row.firmware, row.result]);

    if (hit) pending.push({ job });
    else
      for (const serial of trace?.serials || []) {
        if (found([serial])) pending.push({ job, serial });
      }
  }
  // A known serial narrows a recall across multiple assembly levels. Older
  // batches without explicit pairs keep their conservative whole-job scope.
  function followIssue(job, row, labels) {
    if (!job.trace?.pairings) {
      pending.push({ job });
      return;
    }
    matches.add(job.id);
    const selected = new Set(labels.map(key));
    for (const pair of job.trace.pairings) {
      if (
        pair.inputs.some(
          (input) =>
            input.stockId === row.stockId &&
            input.serials.some((s) => selected.has(key(s))),
        )
      )
        pending.push({ job, serial: pair.serial });
    }
  }
  const visited = new Set();
  while (pending.length) {
    const { job, serial } = pending.pop();
    const id = job.id;
    if (visited.has(id)) continue;
    if (serial) {
      if (!matchedSerials.has(id)) matchedSerials.set(id, new Set());
      const labels = matchedSerials.get(id);
      if (labels.has(serial)) continue;
      labels.add(serial);
    } else {
      visited.add(id);
      matchedSerials.delete(id);
    }
    matches.add(id);
    for (const parent of parents.get(id) || []) {
      if (!serial) pending.push({ job: parent.job });
      else if (parent.row.serials?.some((s) => key(s) === key(serial)))
        followIssue(parent.job, parent.row, [serial]);
    }
  }
  return jobs.filter((job) => matches.has(job.id));
}
