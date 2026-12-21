export const isChangeEvent = (event) =>
  event.type === "part_change" || event.type === "part_change_imported";
const text = (value) => typeof value === "string" && !!value.trim();
const id = (value) =>
  text(value) && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const row = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const states = {
  inquiry: ["open", "closed"],
  change: ["requested", "details", "accepted", "declined", "released"],
};

function validQuestions({ history, questions, kind, recipients, fileIds }) {
  const opening = history[0];
  if (
    (opening.action === "inquiry" && questions.length === 0) ||
    questions.some(
      (q) =>
        !row(q) ||
        !Array.isArray(q.fileIds) ||
        !Array.isArray(q.messages) ||
        !q.messages.every(row),
    )
  )
    return false;
  if (opening.question === undefined)
    return questions.every((q) => text(q.question));
  // Conversion may replace the formal recipients. Only an explicit,
  // traceable handoff can route an original reply slot to another person.
  if (!Array.isArray(opening.recipients)) return false;
  const assigned = [...opening.recipients];
  for (const entry of history) {
    if (entry.action !== "transfer" || !entry.questionIds) continue;
    if (
      !Array.isArray(entry.questionIds) ||
      !id(entry.fromId) ||
      !id(entry.toId)
    )
      return false;
    for (const slot of entry.questionIds) {
      const i = questions.findIndex((q) => q.id === slot);
      if (i < 0 || assigned[i] !== entry.fromId) return false;
      assigned[i] = entry.toId;
    }
  }
  const audience = [...new Set(assigned)];
  return (
    opening.action === "inquiry" &&
    text(opening.question) &&
    typeof opening.dimensions === "string" &&
    Array.isArray(opening.fileIds) &&
    opening.recipients.length === questions.length &&
    questions.length <= 50 &&
    (kind !== "inquiry" ||
      (recipients.length === audience.length &&
        recipients.every((person, i) => person === audience[i]) &&
        fileIds.length === opening.fileIds.length &&
        fileIds.every((file, i) => file === opening.fileIds[i]))) &&
    new Set(opening.recipients).size === questions.length &&
    new Set(questions.map((q) => q.id)).size === questions.length &&
    questions.every(
      (q, i) =>
        id(q.id) &&
        text(q.personId) &&
        q.personId === assigned[i] &&
        q.opId === opening.opId &&
        q.operation === opening.operation &&
        q.question === undefined &&
        q.dimensions === undefined &&
        q.fileIds.length === 0,
    )
  );
}

function checkRecord(event, data) {
  const record = data?.record;
  const last = Array.isArray(record?.history) && record.history.at(-1);
  if (
    !id(data?.changeId) ||
    data.changeId !== record?.id ||
    !id(event.item_id) ||
    data.source?.id !== event.item_id ||
    !/^[0-9a-f]{32}$/.test(data.partId) ||
    data.record_id != null ||
    data.changes != null ||
    data.record_edit != null ||
    data.snapshot != null ||
    !Object.hasOwn(states, record.kind) ||
    !states[record.kind].includes(record.state) ||
    !Number.isSafeInteger(record.level) ||
    record.level < 1 ||
    !text(record.what) ||
    typeof record.why !== "string" ||
    !last ||
    data.sequence !== record.history.length ||
    last.action !== data.action ||
    last.actorId !== data.actorId ||
    last.participantId !== data.participantId
  )
    throw Error("Invalid part change history in backup.");
  if (
    ![
      record.fileIds,
      record.questions,
      record.actions,
      record.flags,
      record.concerns,
      record.recipients,
    ].every(Array.isArray) ||
    record.fileIds.length > 20 ||
    !record.flags.every(row) ||
    !record.concerns.every(row) ||
    !record.history.every(
      (entry) =>
        row(entry) &&
        text(entry.action) &&
        text(entry.actorId) &&
        text(entry.participantId) &&
        (entry.fileIds === undefined ||
          (Array.isArray(entry.fileIds) &&
            entry.fileIds.every((fileId) => record.fileIds.includes(fileId)))),
    ) ||
    !validQuestions(record) ||
    record.actions.some(
      (a) =>
        !text(a?.text) ||
        typeof a.done !== "boolean" ||
        !["release", "manufacture"].includes(a.due),
    )
  )
    throw Error("Invalid part change details in backup.");
}
function checkImages(record, files, attached) {
  const expected = new Set([
    ...record.fileIds,
    ...record.questions.flatMap((q) => q.fileIds),
  ]);
  if (
    expected.size > 20 ||
    attached.length !== expected.size ||
    attached.some((fileId) => {
      const file = files.get(fileId);
      return (
        !expected.delete(fileId) ||
        file?.state !== "ready" ||
        !file.size ||
        !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.content_type)
      );
    })
  )
    throw Error("A change image is missing or has an invalid history link.");
}

// Project imports retain the evidence but never join the active workflow.
// Keep only sequence numbers and release keys while streaming a large archive.
export function changeBackupIndex() {
  const threads = new Map();
  function check(event, files, links) {
    const data = JSON.parse(event.payload);
    checkRecord(event, data);
    const { record } = data;
    checkImages(record, files, links.get(event.id) || []);

    if (!threads.has(data.changeId))
      threads.set(data.changeId, {
        itemId: event.item_id,
        partId: data.partId,
        level: record.level,
        releaseId: record.releaseId,
        sequences: new Set(),
        max: 0,
      });
    const thread = threads.get(data.changeId);
    if (
      thread.itemId !== event.item_id ||
      thread.partId !== data.partId ||
      thread.level !== record.level ||
      thread.releaseId !== record.releaseId ||
      thread.sequences.has(data.sequence)
    )
      throw Error("Conflicting part change history in backup.");
    thread.sequences.add(data.sequence);
    thread.max = Math.max(thread.max, data.sequence);
    if (record.state === "released") {
      if (
        !id(record.issuedReleaseId) ||
        (thread.issuedReleaseId &&
          (thread.issuedReleaseId !== record.issuedReleaseId ||
            thread.issuedLevel !== record.issuedLevel))
      )
        throw Error("Invalid issued revision in part change history.");
      thread.issuedReleaseId = record.issuedReleaseId;
      thread.issuedLevel = record.issuedLevel;
    }
  }
  function finish(releases) {
    for (const [changeId, thread] of threads) {
      if (thread.sequences.size !== thread.max)
        throw Error("Incomplete part change history in backup.");
      for (const [releaseId, level] of [
        [thread.releaseId, thread.level],
        [thread.issuedReleaseId, thread.issuedLevel],
      ]) {
        if (releaseId == null) continue;
        const release = releases.get(releaseId);
        if (
          release?.itemId !== thread.itemId ||
          release.partId !== thread.partId ||
          release.level !== level ||
          (releaseId === thread.issuedReleaseId &&
            !release.changeIds.has(changeId))
        )
          throw Error("A part change does not match its released revision.");
      }
    }
    for (const [releaseId, release] of releases) {
      for (const changeId of release.changeIds) {
        if (threads.get(changeId)?.issuedReleaseId !== releaseId)
          throw Error(
            "A released revision is missing its part change history.",
          );
      }
    }
  }
  return { check, finish };
}
