// Pure record validation, shared by the preview editor and API.
export const recordPrompts = Object.freeze({
  test: { checked: "What was checked?", method: "Method", result: "Result" },
  problem: {
    happened: "What happened?",
    cause: "Suspected cause",
    resolution: "Resolution",
  },
  note: { text: "Note" },
  change_note: { changed: "What changed?", why: "Why?" },
});
export const recordLabels = Object.freeze({
  test: "Test",
  problem: "Problem",
  note: "Note",
  change_note: "Change record",
});
export const logExperimentPrompts = Object.freeze({
  trying: "What was tried",
  happened: "What happened",
  learned: "What was learned",
  next: "What’s next",
});
export const testLimitationsLabel = "Test limitations";
export function isItemLogEntry(record) {
  return (
    !record.step_id &&
    ["development", "build-test"].includes(record.fields.category)
  );
}
const extraPrompts = {
  limitations: testLimitationsLabel,
  checklist_note: "Checklist Note",
  detailed_note: "Detailed Note",
  prototype: "Prototype / attempt",
  trying: "What are we trying, and why?",
  happened: "What happened?",
  learned: "What did we learn?",
  next: "What next?",
};
export function projectRecordPrompts(value) {
  return {
    ...recordPrompts[value.type],
    ...Object.fromEntries(
      Object.entries(extraPrompts).filter(([key]) =>
        Object.hasOwn(value.fields || {}, key),
      ),
    ),
  };
}
export const MAX_RECORD_FILES = 60;
export function normalizeAttentionDescription(value = "") {
  if (typeof value !== "string" || value.length > 500 || value.includes("\0"))
    throw Error("Attention descriptions must be at most 500 characters.");
  return value.trim();
}
export function normalizeRecordDate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value + "T00:00:00Z")) ||
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) !== value
  )
    throw Error("Enter a valid event date, or leave it blank.");
  return value;
}
export function normalizeProjectRecord(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    !Object.hasOwn(recordPrompts, input.type)
  )
    throw Error("Choose Test, Problem, Note or Change note.");
  const text = (value, max, label) => {
    if (value === undefined) return "";
    if (typeof value !== "string" || value.length > max || value.includes("\0"))
      throw Error(label + " is too long or invalid.");
    return value.trim();
  };
  for (const key of Object.keys(input))
    if (!["type", "title", "fields", "event_date", "fileIds"].includes(key))
      throw Error("Unknown record field: " + key);
  const fields = input.fields === undefined ? {} : input.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    throw Error("Record fields must be an object.");
  const normalized = {};
  for (const key of Object.keys(fields)) {
    if (key === "attachments") continue;
    if (
      key === "attention" &&
      input.type === "note" &&
      ["development", "build-test"].includes(fields.category)
    ) {
      const description = normalizeAttentionDescription(fields.attention);
      if (description) normalized.attention = description;
      continue;
    }
    if (
      key === "category" &&
      input.type === "note" &&
      ["photos", "instruction", "development", "build-test"].includes(
        fields.category,
      )
    ) {
      normalized.category = fields.category;
      continue;
    }
    if (
      key === "did_fix" &&
      input.type === "problem" &&
      ["yes", "no", "maybe"].includes(fields.did_fix)
    ) {
      normalized.did_fix = fields.did_fix;
      continue;
    }
    if (
      !Object.hasOwn(recordPrompts[input.type], key) &&
      !Object.hasOwn(extraPrompts, key) &&
      !(input.type === "problem" && key === "status")
    )
      throw Error("Unknown record prompt: " + key);
    if (key === "status") continue;
    const value = text(
      fields[key],
      5000,
      recordPrompts[input.type][key] || extraPrompts[key],
    );
    if (value || ["checklist_note", "detailed_note"].includes(key))
      normalized[key] = value;
  }
  if (input.type === "problem") {
    if (
      fields.status !== undefined &&
      !["open", "resolved"].includes(fields.status)
    )
      throw Error("Choose Open or Resolved.");
    normalized.status = fields.status || "open";
    if (normalized.did_fix)
      normalized.status = normalized.did_fix === "yes" ? "resolved" : "open";
  }
  const fileIds = input.fileIds === undefined ? [] : input.fileIds;
  if (
    !Array.isArray(fileIds) ||
    fileIds.length > MAX_RECORD_FILES ||
    new Set(fileIds).size !== fileIds.length ||
    fileIds.some(
      (id) =>
        typeof id !== "string" ||
        !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id),
    )
  )
    throw Error("Choose at most 60 distinct uploaded files.");
  if (fields.attachments !== undefined) {
    if (
      !fields.attachments ||
      typeof fields.attachments !== "object" ||
      Array.isArray(fields.attachments)
    )
      throw Error("Invalid named attachments.");
    const attachments = {};
    for (const [key, list] of Object.entries(fields.attachments)) {
      if (
        (key !== "support" && !Object.hasOwn(recordPrompts[input.type], key)) ||
        !Array.isArray(list) ||
        list.length > 12 ||
        new Set(list.map((entry) => entry?.id)).size !== list.length
      )
        throw Error("Choose up to 12 attachments per prompt.");
      attachments[key] = list.map((entry) => {
        if (
          !entry ||
          typeof entry !== "object" ||
          Object.keys(entry).some((name) => !["id", "name"].includes(name)) ||
          !fileIds.includes(entry.id)
        )
          throw Error(
            "A named attachment must refer to an uploaded file on this record.",
          );
        return { id: entry.id, name: text(entry.name, 120, "Attachment name") };
      });
    }
    if (Object.values(attachments).some((list) => list.length))
      normalized.attachments = attachments;
  }
  if (
    normalized.category === "build-test" &&
    !text(input.title, 180, "What happened")
  )
    throw Error("Describe what happened.");
  if (
    !Object.entries(normalized).some(
      ([key, value]) =>
        !["status", "category", "did_fix", "attachments"].includes(key) &&
        !!value,
    ) &&
    !fileIds.length &&
    !(
      input.type === "note" &&
      ["instruction", "development", "build-test"].includes(fields.category) &&
      typeof input.title === "string" &&
      input.title.trim()
    )
  )
    throw Error("Add at least one meaningful field or attachment.");
  const event_date = normalizeRecordDate(
    text(
      input.event_date === null ? undefined : input.event_date,
      10,
      "Event date",
    ),
  );
  const first = Object.entries(normalized).find(
    ([key, value]) =>
      !["status", "category", "did_fix"].includes(key) &&
      typeof value === "string" &&
      value,
  )?.[1];
  return {
    type: input.type,
    title:
      text(input.title, 180, "Title") ||
      first?.split(/\r?\n/)[0].slice(0, 100) ||
      recordLabels[input.type] + " with attachments",
    fields: normalized,
    event_date,
    fileIds: [...fileIds],
  };
}
