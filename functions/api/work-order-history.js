import { statement } from "./project-state.js";
import { operationNotesSQL } from "./operation-instructions.js";
import { CommandConflict } from "./project-command.js";

export const closedJob = (job) =>
  !!(job.completedAt || job.cancelledAt || job.scrappedAt);

// A photograph is an aid for current production. Keeping its ID on a past
// job would either pin an upload forever or display a broken image later.
// Leave shared files and the live part alone, including signed release data.
function stripPictures(group) {
  group.details = (group.details || []).filter(
    (entry) => entry.kind !== "photo",
  );
  for (const entry of group.details) delete entry.photoIds;
  for (const setup of group.setups || []) stripPictures(setup);
}

export function textOnlyJob(job) {
  if (!closedJob(job)) return job;
  for (const op of job.operations) stripPictures(op);
  if (job.releaseFiles)
    job.releaseFiles = job.releaseFiles.filter(
      (file) =>
        !/^image\//i.test(file.content_type || "") &&
        !/\b(?:photo|picture)\b/i.test(file.kind || ""),
    );
  return job;
}

// Called inside the inventory command, once, on the transition to closed.
// Capturing the original part's revision in the same admission fence prevents
// an edit racing completion from silently changing the note that was recorded.
export async function freezeOrder(db, ownerId, job, revisions) {
  const row = await statement(
    db,
    `SELECT p.id, p.revision,
      coalesce(json_extract(src.fields,'$.manufacturing.partNotes'),'') AS part,
      ${operationNotesSQL} AS operations
     FROM engine_items i
     LEFT JOIN engine_item_links l ON l.project_id=i.project_id AND l.item_id=i.id
     JOIN engine_items src ON src.project_id=coalesce(l.source_project_id,i.project_id)
       AND src.id=coalesce(l.source_item_id,i.id)
     JOIN engine_projects p ON p.id=src.project_id AND p.owner_id=?
     WHERE i.project_id=? AND i.id=?`,
    ownerId,
    job.projectId,
    job.itemId,
  ).first();
  if (!row || (revisions.has(row.id) && revisions.get(row.id) !== row.revision))
    throw new CommandConflict(
      "The part changed. Refresh the order before closing it.",
    );
  revisions.set(row.id, row.revision);
  const operations = JSON.parse(row.operations);
  job.historyNotes = { part: row.part };
  for (const op of job.operations) {
    if (Object.hasOwn(operations, op.sourceOpId))
      op.partNotes = operations[op.sourceOpId];
  }
  textOnlyJob(job);
}

// Keep the searchable route, recorded actuals, lot/serial relationships and
// service events in the ledger. Lists do not need the full instruction book.
export function jobSummary(job) {
  const { historyNotes, templates, releaseFiles, operations, ...fields } = job;
  return {
    ...fields,
    operations: operations.map((op) => {
      const { details, setups, specs, drawingCheck, partNotes, ...info } = op;
      return { ...info, details: [] };
    }),
    templates: [],
    historySummary: true,
  };
}
