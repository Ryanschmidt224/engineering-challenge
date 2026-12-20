// Derive each person's queue from the latest immutable records. The person
// picker is an administrator's view of the work, never an account switch.
function sorted(rows) {
  return rows.sort((a, b) =>
    b.record.updatedAt.localeCompare(a.record.updatedAt),
  );
}

export function questionRows(scopes, personId) {
  const rows = [];
  for (const scope of scopes)
    for (const record of scope.records) {
      for (const question of record.questions) {
        const current = record.kind === "inquiry" && record.state === "open";
        const mine = question.personId === personId;
        const addressed = question.nextId === personId;
        const involved =
          mine ||
          question.messages.some(
            (message) => message.participantId === personId,
          );
        let status;
        if (question.state === "answered") {
          if (!involved) continue;
          status = "answered";
        } else if (!current) continue;
        else if (addressed) status = "open";
        else if (involved) status = "waiting";
        else continue;
        // A clarification is the specific question addressed to this person.
        // Other participants' estimates and replies stay in the full inquiry.
        const last = question.messages.at(-1);
        const prompt =
          addressed && ["ask", "info"].includes(last?.answer)
            ? last.note
            : question.question;
        rows.push({
          scope,
          record,
          question,
          status,
          opId: question.opId,
          prompt,
        });
      }
    }
  return sorted(rows);
}

const dueLabel = {
  release: "Before release",
  manufacture: "Before manufacture",
};
const notices = {
  requested: "Change requested",
  details: "More information requested",
  declined: "Request declined",
  accepted: "Accepted into draft",
  released: "Released",
};
export function changeRows(scopes, personId) {
  const rows = [];
  for (const scope of scopes)
    for (const record of scope.records) {
      if (record.kind !== "change") continue;
      const mine = record.requesterId === personId;
      const owner = scope.ownerId === personId;
      const rowsBefore = rows.length;
      const add = (label, prompt, opId, status = "open", noticeId) =>
        rows.push({ scope, record, label, prompt, opId, status, noticeId });
      if (record.state === "requested" && owner)
        add("Review request", record.what);
      if (record.state === "details" && mine)
        add(notices.details, record.reason || record.what);
      if (record.state === "declined") {
        if (mine)
          add(
            notices.declined,
            record.what,
            null,
            "declined",
            record.id + "/" + record.updatedAt,
          );
        continue;
      }
      if (record.state !== "released") {
        for (const issue of record.concerns)
          if (!issue.resolution && issue.reviewerId === personId)
            add("Review concern", issue.note, issue.opId);
      }
      if (record.state === "accepted" || record.state === "released") {
        for (const entry of record.actions)
          if (!entry.done && entry.personId === personId)
            add(
              "Complete action · " + dueLabel[entry.due],
              entry.text,
              entry.opId,
            );
        if (record.state === "accepted" && owner) {
          const blocked =
            record.concerns.some((issue) => !issue.resolution) ||
            record.actions.some((a) => a.due === "release" && !a.done);
          add(
            blocked ? "Awaiting release actions" : "Review release checklist",
            record.what,
            null,
            blocked ? "waiting" : "open",
          );
        }
      }
      for (const flag of record.flags)
        if (
          flag.personId === personId &&
          (flag.immediate || record.state === "released")
        )
          add(
            flag.immediate ? "Operation flag" : "Review before manufacture",
            flag.note,
            flag.opId,
            "notices",
            flag.id,
          );
      if (
        rows.length === rowsBefore &&
        (mine || owner || record.recipients.includes(personId))
      ) {
        const waiting =
          (mine && record.state === "requested") ||
          (owner && record.state === "details");
        add(
          notices[record.state],
          record.what,
          null,
          waiting ? "waiting" : "notices",
          !waiting &&
            !owner &&
            (mine ||
              record.state === "requested" ||
              record.selectedRecipients?.includes(personId))
            ? record.id + "/" + record.state
            : null,
        );
      }
    }
  return sorted(rows);
}

export function attachChanges(records, scopes) {
  const byPart = new Map(scopes.map((scope) => [scope.partId, scope]));
  for (const row of records) {
    const scope = byPart.get(row.partId);
    row.changes = [];
    row.inquiries = [];
    row.questions = [];
    if (!scope || row.kind === "project") continue;
    const relevant = (entry) =>
      !row.operationId || row.operationId === entry.opId;
    if (row.ownerId)
      row.questions = questionRows([scope], row.ownerId).filter(
        (entry) => entry.status === "open" && relevant(entry),
      );
    for (const record of scope.records) {
      if (record.kind === "inquiry") {
        if (record.state === "open" && record.questions.some(relevant))
          row.inquiries.push(record);
      } else if (["requested", "details", "accepted"].includes(record.state)) {
        if (
          !row.operationId ||
          [...record.actions, ...record.concerns, ...record.flags].some(
            relevant,
          )
        )
          row.changes.push(record);
      } else if (
        record.state === "released" &&
        record.actions.some((entry) => !entry.done && relevant(entry))
      )
        row.changes.push(record);
    }
  }
}
