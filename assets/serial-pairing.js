// Work Orders and My Work use the same frozen issue list. Only send the
// identifiers needed by the inspector, never prices or supplier notes.
export function serialComponents(job) {
  const result = [];
  for (const [index, c] of (job.assembly?.components || []).entries()) {
    const serials = (job.materialHistory || []).flatMap((row) =>
      row.kind === "consume" && row.stockId === c.stockId
        ? row.serials || []
        : [],
    );
    if (!serials.length) continue;
    const per = c.perAssembly ?? c.required / (job.quantity || 1);
    if (!Number.isInteger(per) || per < 1) continue;
    result.push({
      index,
      number: c.partNumber || c.partName,
      per,
      serials,
      loose: c.required - serials.length,
    });
  }
  return result;
}
