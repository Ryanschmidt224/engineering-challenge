import { uuid } from "./project-state.js";
import { validSavedChecklist } from "./change-checklist-backup.js";
import { isChangeEvent, changeBackupIndex } from "./change-backup.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { manufacturingReferences } from "../../assets/manufacturing/model.js";
import { releaseCopyType } from "../../assets/release-sources.js";
import {
  MAX_RESTORE_ROW_BYTES,
  restoreEntry,
} from "./project-backup-metadata.js";

// An archive is editable even when restored to the original project ID.
// Retain the evidence but never import authority to assign work, hold
// production or authorize manufacture. Repeating a copy leaves its labels alone.
const importedTypes = {
  part_released: "part_release_imported",
  operation_approved: "operation_approval_imported",
  operation_review: "operation_review_imported",
  operation_instructions: "operation_instructions_imported",
  part_change: "part_change_imported",
};
export function importedEvent(row) {
  if (typeof row.type !== "string" || row.type.includes("\0"))
    throw Error("Invalid event type in backup.");
  if (!Object.hasOwn(importedTypes, row.type)) return row;
  return {
    ...row,
    type: importedTypes[row.type],
    title: "Imported history · " + row.title,
  };
}

// The event payload is itself JSON text. Count the escaped UTF-8 bytes in
// the actual recovery envelope, which is larger than a streamed export row.
// UUIDs and timestamps have fixed widths. The archive allows 100,000 rows.
export function validateReleaseSize(payload) {
  const id = "0".repeat(36);
  const row = importedEvent({
    id,
    project_id: id,
    item_id: id,
    type: "part_released",
    title: "Revision " + revisionLetter(payload.level) + " released",
    summary: payload.whatChanged.slice(0, 300),
    payload: JSON.stringify(payload),
    created_at: new Date(0).toISOString(),
  });
  if (restoreEntry("events", row, 99999).size > MAX_RESTORE_ROW_BYTES)
    throw Error(
      "This release exceeds the backup recovery limit. Attach large documents as separate files.",
    );
}

function checkPackage(data, frozen) {
  const files = new Map(data.files.map((row) => [row.id, row]));
  const refs = data.snapshot.references;
  const steps = new Set(refs.steps.map((id) => frozen.get(id).id));
  if (
    (refs.file && !files.has(frozen.get(refs.file).id)) ||
    !Array.isArray(data.external) ||
    data.external.some(
      (row) => files.get(row?.fileId)?.content_type !== releaseCopyType,
    ) ||
    !Array.isArray(data.instructions) ||
    data.instructions.some(
      (step) =>
        !steps.has(step?.id) ||
        !Array.isArray(step.photo_ids) ||
        step.photo_ids.some((id) => !files.has(id)),
    )
  )
    throw Error("A released instruction or file is missing from the package.");
  if (data.manufacturing === null) return;
  const plan = data.manufacturing;
  if (!Array.isArray(plan?.operations) || !Array.isArray(data.templates))
    throw Error("Invalid manufacturing plan in released revision.");
  const templates = new Set(data.templates.map((row) => row.id));
  const drawings = plan.operations.flatMap(({ specs }) =>
    specs
      ? [
          specs.drawingId,
          ...specs.fields
            .filter((row) => row.type === "document")
            .map((row) => row.value),
        ]
      : [],
  );
  if (
    drawings.some((id) => id && files.get(id)?.kind !== "drawing") ||
    manufacturingReferences(plan, "photo").some((id) => !files.has(id)) ||
    manufacturingReferences(plan, "instructions").some(
      (id) => !templates.has(id),
    )
  )
    throw Error(
      "A released drawing, photo or template is missing from the package.",
    );
}

// Keep only file identities and ownership keys. Large exports and restores
// pass through here one row at a time, without retaining every history body.
export function releaseBackupIndex(projectId) {
  const changes = changeBackupIndex(),
    files = new Map(),
    links = new Map(),
    configs = new Map(),
    reviews = [],
    releases = new Map(),
    frozen = new Map();
  function collect(table, row) {
    if (table === "files") {
      const { name, sha256, size, content_type, state } = row;
      files.set(row.id, { name, sha256, size, content_type, state });
    }
    if (table === "file_links" && row.event_id) {
      if (!links.has(row.event_id)) links.set(row.event_id, []);
      links
        .get(row.event_id)
        .push(
          (row.active ?? 1) === 1 && row.role === "support"
            ? row.file_id
            : null,
        );
    }
    if (table === "configurations") configs.set(row.id, row.item_id);
    if (table === "snapshot_values") {
      const value = JSON.parse(row.snapshot);
      if (row.kind === "file") {
        const { id, name, sha256, size, content_type, project_id } = value;
        frozen.set(row.id, {
          id,
          name,
          sha256,
          size,
          content_type,
          project_id,
        });
      } else {
        frozen.set(row.id, {
          id: value?.id,
          project_id: value?.project_id,
          item_id: value?.item_id,
          file_id: value?.file_id,
        });
      }
    }
  }
  function fileIdentity(value) {
    const file = files.get(value?.id);
    if (
      file?.state !== "ready" ||
      ["name", "sha256", "size", "content_type"].some(
        (key) => value[key] !== file[key],
      )
    ) {
      throw Error(
        "A released file is missing or differs from the backup file.",
      );
    }
  }
  // validateSnapshotReferences has already checked the reference lists and
  // kinds. Each saved value must also belong to this exact snapshot.
  function checkPart(part, source) {
    const refs = part.references;
    if (!part.item?.id || part.occurrence?.root?.id !== source)
      throw Error("A released part has an invalid source.");
    for (const [name, raw] of Object.entries(refs)) {
      for (const id of Array.isArray(raw) ? raw : raw === null ? [] : [raw]) {
        const value = frozen.get(id);
        if (!value?.id || value.project_id !== source)
          throw Error("A released value has an invalid project.");
        if (name === "file" || name === "files") fileIdentity(value);
        else if (name === "file_links") {
          if (
            files.get(value.file_id)?.state !== "ready" ||
            (value.item_id && value.item_id !== part.item.id)
          )
            throw Error("Invalid released file link.");
        } else if (
          (name === "selection" ? value.id : value.item_id) !== part.item.id
        )
          throw Error("A released value belongs to a different part.");
      }
    }
  }
  function check(event) {
    if (isChangeEvent(event)) return changes.check(event, files, links);
    if (reviewKinds.has(event.type)) {
      reviews.push(reviewEntry(event));
      return;
    }
    if (!isRelease(event)) return;
    const data = JSON.parse(event.payload),
      snapshot = data?.snapshot;
    const source = snapshot?.occurrence?.root?.id;
    if (
      snapshot?.format !== 5 ||
      !source ||
      (event.type === "part_released" && source !== projectId) ||
      snapshot.item?.id !== event.item_id ||
      data.source?.id !== event.item_id ||
      [data.whatChanged, data.whyChanged, data.releasedBy].some(
        (value) => typeof value !== "string" || !value.trim(),
      ) ||
      configs.get(data.configurationId) !== event.item_id ||
      !/^[0-9a-f]{32}$/.test(data.partId) ||
      !Number.isSafeInteger(data.level) ||
      data.level < 1 ||
      data.level !== snapshot.item.revision_level ||
      !Array.isArray(data.files)
    )
      throw Error("Invalid released revision in backup.");
    const attached = links.get(event.id) || [],
      ids = new Set(attached);
    if (attached.length !== ids.size || data.files.length !== ids.size)
      throw Error("A released file link is missing or duplicated.");
    for (const file of data.files) {
      fileIdentity(file);
      if (!ids.delete(file.id))
        throw Error("A released file has no active link to its release.");
    }
    for (const part of [snapshot, ...(snapshot.parts || [])])
      checkPart(part, source);
    checkPackage(data, frozen);
    const changeIds = new Set(
      Array.isArray(data.changeIds) ? data.changeIds : [],
    );
    if (
      (data.changeIds !== undefined || data.checklist !== undefined) &&
      (!Array.isArray(data.changeIds) ||
        changeIds.size !== data.changeIds.length ||
        !validSavedChecklist(data.checklist) ||
        data.checklist.changeIds.length !== changeIds.size ||
        !data.checklist.changeIds.every((id) => changeIds.has(id)))
    )
      throw Error("Invalid change checklist in released revision.");
    const versions = new Map();
    if (!Array.isArray(data.operationVersions ?? []))
      throw Error("Invalid released operation versions.");
    for (const row of data.operationVersions || []) {
      if (
        !uuid(row?.id) ||
        versions.has(row.id) ||
        !Number.isSafeInteger(row.instructions?.level) ||
        row.instructions.level < 1 ||
        !validSupplement(row)
      )
        throw Error("Invalid released operation version.");
      versions.set(row.id, row);
    }
    const operations = new Map();
    for (const { id } of data.manufacturing?.operations || []) {
      if (!uuid(id) || operations.has(id))
        throw Error("Invalid released operation.");
      const version = versions.get(id);
      operations.set(id, {
        instructionLevel: version?.instructions.level || 1,
        instructionId: version?.instructionId || "",
        sequence: 0,
        approved: false,
      });
    }
    for (const id of versions.keys())
      if (!operations.has(id)) throw Error("No matching released operation.");
    releases.set(event.id, {
      changeIds,
      itemId: event.item_id,
      partId: data.partId,
      level: data.level,
      operations,
    });
  }
  function finish() {
    changes.finish(releases);
    // UUID order can put a review before its release or an instruction edit
    // before its approval. Check each operation in its logical order.
    for (const review of reviews.sort((a, b) => a.sequence - b.sequence)) {
      const release = releases.get(review.releaseId);
      const op = release?.operations.get(review.opId);
      if (
        !op ||
        release.itemId !== review.itemId ||
        release.partId !== review.partId ||
        release.level !== review.level ||
        review.sequence !== op.sequence + 1 ||
        op.approved !== (review.kind === "instructions")
      )
        throw Error("A review does not match the released operation history.");
      const next = review.instructionLevel ?? op.instructionLevel;
      if (
        next < op.instructionLevel ||
        (next === op.instructionLevel &&
          review.instructionId !== op.instructionId) ||
        (review.kind === "instructions" && next === op.instructionLevel) ||
        (review.status !== "approved" && next !== op.instructionLevel)
      )
        throw Error(
          "Invalid instruction version in released operation history.",
        );
      op.sequence = review.sequence;
      op.instructionId = review.instructionId;
      op.instructionLevel = next;
      op.approved = review.kind !== "review";
    }
  }
  return { collect, check, finish };
}
const isRelease = (event) =>
  event.type === "part_released" || event.type === "part_release_imported";
const reviewKinds = new Map([
  ["operation_approved", "approval"],
  [importedTypes.operation_approved, "approval"],
  ["operation_review", "review"],
  [importedTypes.operation_review, "review"],
  ["operation_instructions", "instructions"],
  [importedTypes.operation_instructions, "instructions"],
]);
const statuses = {
  review: ["pending", "deferred", "attention"],
  approval: ["approved", "unchanged"],
  instructions: ["approved"],
};

function validSupplement({ instructionText = "", instructionId = "" }) {
  return (
    typeof instructionText === "string" &&
    instructionText.length <= 4000 &&
    !instructionText.includes("\0") &&
    (instructionText ? uuid(instructionId) : instructionId === "")
  );
}

// Retain only identifiers and levels during streaming. The original one-time
// approval is the first entry when a legacy archive has no review sequence.
function reviewEntry(event) {
  const kind = reviewKinds.get(event.type);
  const data = JSON.parse(event.payload);
  const legacy = kind === "approval" && data.sequence === undefined;
  const { releaseId, opId, partId, level, instructionLevel } = data;
  const sequence = legacy ? 1 : data.sequence;
  const status = legacy && data.status === undefined ? "approved" : data.status;
  if (
    !statuses[kind].includes(status) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    ((!legacy || instructionLevel !== undefined) &&
      (!Number.isSafeInteger(instructionLevel) || instructionLevel < 1)) ||
    (status === "attention" &&
      (typeof data.note !== "string" || !data.note.trim())) ||
    (kind === "instructions" && typeof data.instructionText !== "string") ||
    !validSupplement(data)
  )
    throw Error("Invalid released operation review in backup.");
  return {
    releaseId,
    opId,
    partId,
    level,
    itemId: event.item_id,
    instructionLevel,
    instructionId: data.instructionId || "",
    sequence,
    status,
    kind,
  };
}

export function validateReleaseHistory(manifest) {
  const tables = manifest.tables;
  if (
    !tables.events.some(
      (event) =>
        isChangeEvent(event) || isRelease(event) || reviewKinds.has(event.type),
    )
  )
    return;
  const index = releaseBackupIndex(manifest.project.id);
  for (const table of [
    "files",
    "file_links",
    "configurations",
    "snapshot_values",
  ])
    for (const row of tables[table]) index.collect(table, row);
  for (const event of tables.events) index.check(event);
  index.finish();
}
