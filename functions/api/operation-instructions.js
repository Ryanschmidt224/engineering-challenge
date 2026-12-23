import { CommandConflict } from "./project-command.js";
import { statement, text } from "./project-state.js";

// Project only notes from the original part, never the rest of its draft.
// Keep explicit blanks so clearing a note hides older work order snapshots.
export const operationNotesSQL = `(SELECT json_group_object(
  json_extract(op.value,'$.id'),json_extract(op.value,'$.partNotes'))
  FROM json_each(src.fields,'$.manufacturing.operations') op
  WHERE json_type(op.value,'$.partNotes')='text')`;

// A pinned, older design can still receive shop instructions. Its edits reserve
// revision numbers, but its text must never leak into a different design.
// Each MAX below has a unique winner (one release per part level and one
// approval per instruction level on a given release). SQLite takes the other
// fields from that winning row, independent of restore or insertion order.
export async function operationHistory(db, projectId, itemId, opId = null) {
  const args = [projectId, itemId, ...(opId ? [opId] : [])];
  const [releases, approvals] = await db.batch([
    statement(
      db,
      `SELECT e.id AS releaseId, v.value AS version, MAX(json_extract(e.payload,'$.level')) AS level
       FROM engine_events e JOIN json_each(e.payload,'$.operationVersions') v
       WHERE e.project_id=? AND e.item_id=? AND e.type='part_released'
       ${opId ? "AND json_extract(v.value,'$.id')=?" : ""}
       GROUP BY json_extract(v.value,'$.id')`,
      ...args,
    ),
    statement(
      db,
      `SELECT json_extract(payload,'$.opId') AS opId, json_extract(payload,'$.releaseId') AS releaseId,
              json_extract(payload,'$.instructionText') AS instructionText,
              json_extract(payload,'$.instructionId') AS instructionId,
              MAX(json_extract(payload,'$.instructionLevel')) AS instructionLevel
       FROM engine_events WHERE project_id=? AND item_id=?
       AND type IN ('operation_approved','operation_instructions')
       ${opId ? "AND json_extract(payload,'$.opId')=?" : ""}
       GROUP BY opId, releaseId`,
      ...args,
    ),
  ]);
  const prior = new Map();
  for (const { releaseId, version } of releases.results) {
    const scope = JSON.parse(version);
    prior.set(scope.id, {
      ...scope,
      releaseId,
      highest: scope.instructions.level,
    });
  }
  for (const review of approvals.results) {
    const scope = prior.get(review.opId);
    if (!scope) continue;
    scope.highest = Math.max(scope.highest, review.instructionLevel);
    if (
      review.releaseId !== scope.releaseId ||
      review.instructionLevel <= scope.instructions.level
    )
      continue;
    scope.instructions.level = review.instructionLevel;
    scope.instructionText = review.instructionText;
    scope.instructionId = review.instructionId;
  }
  return prior;
}

// The approval event stores the complete supplement, including an explicit
// removal. The enclosing project command serializes edits and handles retries.
export async function instructionRevision(db, projectId, itemId, op, body) {
  const current = {
    instructionLevel: op.instructionLevel,
    instructionText: op.instructionText || "",
    instructionId: op.instructionId || "",
  };
  if (body.instructionText === undefined) return current;
  if (body.expectedInstructionLevel !== current.instructionLevel)
    throw new CommandConflict(
      "Review the current instruction revision before saving.",
    );
  const value = text(body.instructionText, 4000, "Operation instructions");
  if (value === current.instructionText) return current;
  const prior = await operationHistory(db, projectId, itemId, op.id);
  return {
    instructionLevel:
      Math.max(current.instructionLevel, prior.get(op.id)?.highest || 0) + 1,
    instructionText: value,
    instructionId: value ? crypto.randomUUID() : "",
  };
}

// Stamp the job copy, never the frozen plan or a previously approved job.
export function productionOperation(operation, review) {
  const next = { ...operation, instructionLevel: review.instructionLevel };
  if (review.toolingLevel) next.toolingLevel = review.toolingLevel;
  if (review.instructionText)
    next.details = [
      ...operation.details,
      {
        id: review.instructionId,
        kind: "procedure",
        value: review.instructionText,
      },
    ];
  return next;
}

export function productionInstructions(saved, notes = {}) {
  if (!saved.manufacturing) return saved;
  const byId = new Map(saved.operations.map((op) => [op.id, op]));
  const operations = saved.manufacturing.operations.map((op) => {
    const review = byId.get(op.id);
    const copy = review?.approvedAt ? productionOperation(op, review) : op;
    // Retain the note seen at issue time if this operation is later removed.
    return notes[op.id] ? { ...copy, partNotes: notes[op.id] } : copy;
  });
  return { ...saved, manufacturing: { ...saved.manufacturing, operations } };
}
