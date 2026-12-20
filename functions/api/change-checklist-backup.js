// Release backups carry frozen labels and IDs, so validating a restored
// checklist must never consult today's part graph or ownership.
export function validSavedChecklist(form) {
  const nonempty = (value) => typeof value === "string" && !!value.trim();
  if (
    !form ||
    !nonempty(form.ownerId) ||
    !nonempty(form.owner) ||
    !/^[0-9a-f]{64}$/.test(form.version) ||
    ![form.rows, form.related, form.changeIds, form.requests].every(
      Array.isArray,
    ) ||
    !form.rows.length ||
    !form.changeIds.length ||
    !form.changeIds.every(nonempty) ||
    new Set(form.changeIds).size !== form.changeIds.length ||
    form.rows.some((row) => !nonempty(row?.id) || !nonempty(row.label)) ||
    new Set(form.rows.map((row) => row.id)).size !== form.rows.length ||
    form.related.some(
      (row) =>
        !nonempty(row?.id) ||
        !nonempty(row.name) ||
        !nonempty(row.role) ||
        (row.partId !== null &&
          (row.id !== row.partId || !/^[a-f0-9]{32}$/.test(row.partId))),
    ) ||
    new Set(form.related.map((row) => row.id)).size !== form.related.length
  )
    return false;
  const answersValid = (rows, answers, allowed) =>
    answers &&
    typeof answers === "object" &&
    !Array.isArray(answers) &&
    Object.keys(answers).length === rows.length &&
    rows.every(
      (row) =>
        Object.hasOwn(answers, row.id) && allowed.includes(answers[row.id]),
    );
  if (
    !answersValid(form.rows, form.answers, ["yes", "no"]) ||
    !answersValid(form.related, form.impacts, ["affected", "unaffected"])
  )
    return false;
  const affected = new Set(
    form.related
      .filter((row) => row.partId && form.impacts[row.id] === "affected")
      .map((row) => row.partId),
  );
  return (
    form.requests.every(
      (request) =>
        nonempty(request?.changeId) &&
        form.changeIds.includes(request.fromChangeId) &&
        affected.delete(request.partId),
    ) && !affected.size
  );
}
