import { revisionLetter } from "../../assets/project-presentation.js";
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { addEvent, text } from "./project-state.js";
import { instructionRevision } from "./operation-instructions.js";
import { pendingManufacture } from "./change-index.js";

export const reviewTypes =
  "('operation_review','operation_approved','operation_instructions')";

// A release can have multiple review notes, exactly one initial approval and
// further signed instruction revisions. Sequence survives a reordered restore.
export function reviewIndex(rows) {
  const index = new Map();
  for (const row of rows) {
    const data = JSON.parse(row.payload);
    const key = [row.project_id, row.item_id, data.releaseId, data.opId].join(
      "/",
    );
    if (!index.has(key)) index.set(key, []);
    const approved = row.type !== "operation_review";
    index.get(key).push({
      status: approved ? data.status || "approved" : data.status,
      reviewedBy: data.reviewedBy || data.approvedBy || "",
      reviewedAt: row.created_at,
      recordedBy: data.recordedBy || data.approvedBy || "",
      approvedBy: approved ? data.approvedBy : "",
      approvedAt: approved ? row.created_at : "",
      instructionLevel: data.instructionLevel,
      instructionText: data.instructionText || "",
      instructionId: data.instructionId || "",
      participantId: data.participantId || null,
      note: data.note || "",
      sequence: data.sequence || 1,
    });
  }
  for (const events of index.values())
    events.sort((a, b) => a.sequence - b.sequence);
  return index;
}

export function reviewedOperations(release, index, directory) {
  const {
    projectId,
    itemId,
    releaseId,
    level,
    manufacturing,
    operationVersions,
    imported,
  } = release;
  const versions = new Map((operationVersions || []).map((v) => [v.id, v]));
  return (manufacturing?.operations || []).map((op) => {
    const scope = versions.get(op.id);
    const history = imported
      ? []
      : index.get([projectId, itemId, releaseId, op.id].join("/")) || [];
    const last = history.at(-1);
    const current = !imported && directory?.reviewer(projectId, itemId, op.id);
    return {
      id: op.id,
      title: op.title,
      department: op.department || "",
      owner: scope?.owner?.name || op.assignee || op.department || "",
      ownerId: scope?.owner?.id || null,
      reviewer: current?.owner || "",
      reviewerId: current?.ownerId || null,
      recordedBy: last?.recordedBy || "",
      instructionLevel:
        last?.instructionLevel || scope?.instructions?.level || 1,
      instructionText: last?.instructionText ?? scope?.instructionText ?? "",
      instructionId: last?.instructionId ?? scope?.instructionId ?? "",
      toolingLevel: scope?.tooling?.level || null,
      level,
      status: last?.status || "pending",
      approvedBy: last?.approvedBy || "",
      approvedAt: last?.approvedAt || "",
      reviewedBy: last?.reviewedBy || "",
      reviewedAt: last?.reviewedAt || "",
      note: last?.note || "",
      history,
    };
  });
}

const titles = {
  pending: "returned to review",
  deferred: "deferred until manufacture",
  attention: "needs attention",
  unchanged: "reviewed without changes",
  approved: "approved",
};

export async function recordReview(
  db,
  input,
  saved,
  body,
  administrator,
  directory,
) {
  const { projectId, itemId, partId, level, releaseId } = saved;
  const { opId, status = "approved" } = body;
  if (typeof status !== "string" || !Object.hasOwn(titles, status))
    throw Error("Choose a manufacturing review decision.");
  const op = saved.operations.find((row) => row.id === opId);
  if (!op) throw Error("Select an operation on the released plan.");
  const { ownerId, owner } = directory.reviewer(projectId, itemId, opId);
  if (
    body.routingVersion !== undefined &&
    body.routingVersion !== directory.routingVersion
  )
    throw new CommandConflict(
      "The review owner changed. Refresh before recording a decision.",
    );
  // Earlier clients omit both fields. They can only act for the administrator.
  const participantId =
    body.participantId === undefined ? directory.personId : body.participantId;
  if (participantId !== ownerId)
    throw Object.assign(
      Error("Record this decision for the current operation owner."),
      { status: 403 },
    );
  const approving = status === "approved" || status === "unchanged";
  if (
    op.approvedAt &&
    (status !== "approved" || body.instructionText === undefined)
  )
    throw new CommandConflict(
      "This operation is already approved for this revision.",
    );
  if (status !== "approved" && body.instructionText !== undefined)
    throw Error("Use Complete and approve to issue revised instructions.");
  if (
    approving &&
    saved.changeIds &&
    (await pendingManufacture(db, projectId, itemId, releaseId)).some(
      (a) => !a.opId || a.opId === opId,
    )
  )
    throw new CommandConflict(
      "Complete the pending change actions for this operation before approval.",
    );
  const note = text(body.note, 5000, "Review note", status === "attention");
  if (!approving && op.status === status && op.note === note)
    throw new CommandConflict("This review is already up to date.");
  const version = await instructionRevision(db, projectId, itemId, op, body);
  if (op.approvedAt && version.instructionLevel === op.instructionLevel)
    throw new CommandConflict(
      "Change the instructions before approving a new version.",
    );
  const type = op.approvedAt
    ? "operation_instructions"
    : approving
      ? "operation_approved"
      : "operation_review";
  const payload = {
    releaseId,
    partId,
    level,
    opId,
    title: op.title,
    owner,
    ownerId,
    ...version,
    toolingLevel: op.toolingLevel,
    status,
    reviewedBy: ownerId ? owner : administrator,
    participantId,
    ...(approving && { approvedBy: administrator }),
    actorId: input.actorId,
    recordedBy: administrator,
    note,
    sequence: op.history.length + 1,
  };
  return commitProjectCommand(db, input, (w) => {
    directory.guard(w);
    const title =
      op.title +
      " " +
      titles[status] +
      " for revision " +
      revisionLetter(level);
    const eventId = addEvent(
      w,
      projectId,
      itemId,
      type,
      title,
      payload,
      note.slice(0, 300),
    );
    return {
      eventId,
      itemId,
      releaseId,
      level,
      opId,
      status,
      instructionLevel: version.instructionLevel,
    };
  });
}
