// The release owns the approved PDF. Query its immutable event so
// older jobs and archived drawings get the same check as new work.
import { drawingPdf } from "../../assets/manufacturing/spec-model.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { rows, statement } from "./project-state.js";
import { reject } from "./vendor-store.js";

export async function releaseDrawings(db, ownerId, lines) {
  const ids = [...new Set(lines.map((row) => row?.releaseId).filter(Boolean))];
  if (!ids.length) return null;
  // A signed release with no drawings must yield an empty allow-list.
  // Falling back to the live catalog here would admit the next draft.
  const records = await rows(
    db,
    `SELECT e.project_id AS projectId, e.id AS releaseId, e.created_at AS createdAt,
       json_extract(e.payload,'$.level') AS level, d.value AS drawing,
       f.r2_key, f.sha256 AS storedHash, f.name AS storedName, f.size AS storedSize, f.content_type
     FROM engine_events e JOIN engine_projects p ON p.id=e.project_id
     LEFT JOIN json_each(e.payload,'$.files') d ON json_extract(d.value,'$.kind')='drawing'
     LEFT JOIN engine_files f ON f.project_id=e.project_id AND f.id=json_extract(d.value,'$.id') AND f.state='ready'
     WHERE p.owner_id=? AND p.restore_job_id IS NULL
       AND e.type IN ('part_released','part_release_imported')
       AND e.id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS(SELECT 1 FROM engine_project_deletions x WHERE x.project_id=p.id)`,
    ownerId,
    JSON.stringify(ids),
  );
  if (new Set(records.map((r) => r.releaseId)).size !== ids.length)
    reject(
      409,
      "Cannot verify the released drawings. Review the work order before sharing files.",
    );
  const files = new Map();
  for (const row of records) {
    if (!row.drawing) continue;
    const drawing = JSON.parse(row.drawing);
    if (!drawingPdf(drawing)) continue;
    const { projectId, createdAt } = row;
    const file = {
      projectId,
      fileId: drawing.id,
      name: drawing.name,
      size: drawing.size,
      sha256: drawing.sha256,
    };
    const revision = revisionLetter(row.level);
    // A saved supplier copy can outlive its original. Only use the
    // original as a source when its stored metadata still agrees.
    const key =
      row.storedHash === file.sha256 &&
      row.storedSize === file.size &&
      row.storedName === file.name &&
      row.content_type === drawing.content_type
        ? row.r2_key
        : "";
    files.set(projectId + "/" + drawing.id, {
      file,
      createdAt,
      key,
      revision,
      source: "Released drawing · Rev " + revision,
    });
  }
  return files;
}

// Existing RFQ links predate the release check. Resolve the original
// work order at download time rather than trusting the invitation label.
export async function jobDrawings(db, ownerId, jobId) {
  if (!jobId) return null;
  const job = await statement(
    db,
    "SELECT json_extract(payload,'$.releaseId') AS releaseId FROM inventory_routes WHERE owner_id=? AND kind='batches' AND id=? AND json_extract(payload,'$.recordType')='workOrder'",
    ownerId,
    jobId,
  ).first();
  if (!job)
    reject(409, "Review the original work order before sharing drawings.");
  return releaseDrawings(db, ownerId, [job]);
}

export function checkDrawings(manifest, files, revision) {
  if (!manifest) return;
  for (const file of files) {
    if (file.model) continue;
    const expected = manifest.get(file.projectId + "/" + file.fileId);
    if (
      !expected ||
      expected.file.sha256 !== file.sha256 ||
      expected.file.size !== file.size ||
      expected.file.name !== file.name ||
      (revision && expected.revision.toLowerCase() !== revision.toLowerCase())
    )
      reject(
        409,
        "Choose only PDF drawings from this work order’s released revision.",
      );
  }
}
