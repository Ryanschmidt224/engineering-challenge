import { drawingPdf } from "../../assets/manufacturing/spec-model.js";
import {
  statement,
  decode,
  ProjectNotFound,
  ownedProjectFilter,
  uuid,
} from "./project-state.js";
import { operationNotesSQL } from "./operation-instructions.js";

const mediaColumns = `m.id,m.role,m.item_id,m.file_id,m.active,m.caption,m.sort_order,
  f.name,f.content_type`;
const readyFiles = `JOIN engine_files f ON f.project_id=m.project_id AND f.id=m.file_id AND f.state='ready'`;
const photos = "m.active=1 AND m.role IN ('photo','picture')";

function gallery(rows) {
  const files = new Map(),
    media = [];
  for (const { name, content_type, ...row } of rows) {
    files.set(row.file_id, { id: row.file_id, name, content_type });
    if (row.role !== "drawing") media.push(row);
  }
  return { media, files: [...files.values()] };
}

// Keep the item's editing revision, live notes and gallery in one snapshot.
// No dependency on the number of other parts or projects in the workshop.
export async function workOrderContext(db, ownerId, projectId, itemId) {
  if (!uuid(itemId)) throw new ProjectNotFound();
  const [part, placements, local, pins, source] = await db.batch([
    statement(
      db,
      `SELECT p.revision AS contextRevision,i.*,
      EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=i.project_id
        AND e.item_id=i.id AND e.type IN ('part_released','part_release_imported')) AS managedSetup
      FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
      JOIN engine_items i ON i.project_id=p.id
      WHERE ${ownedProjectFilter} AND i.id=? AND i.kind='part'`,
      projectId,
      ownerId,
      itemId,
    ),
    statement(
      db,
      "SELECT id,item_id FROM engine_occurrences WHERE project_id=? AND item_id=? ORDER BY id",
      projectId,
      itemId,
    ),
    // Keep older drawings available for released operations.
    statement(
      db,
      `SELECT ${mediaColumns} FROM engine_media m ${readyFiles}
      WHERE m.project_id=? AND m.item_id=? AND (m.role='drawing' OR (${photos}))`,
      projectId,
      itemId,
    ),
    statement(
      db,
      `SELECT l.project_id,l.item_id,l.source_project_id,l.source_item_id,l.source_revision,
      p.revision AS notesRevision,
      coalesce(json_extract(src.fields,'$.manufacturing.partNotes'),'') AS partNotes,
      ${operationNotesSQL} AS operationNotes
      FROM engine_item_links l
      LEFT JOIN engine_projects p ON p.id=l.source_project_id AND p.owner_id=?
        AND p.restore_job_id IS NULL AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
      LEFT JOIN engine_items src ON src.project_id=p.id AND src.id=l.source_item_id
      WHERE l.project_id=? AND l.item_id=?`,
      ownerId,
      projectId,
      itemId,
    ),
    statement(
      db,
      `SELECT ${mediaColumns} FROM engine_item_links l
      JOIN engine_media m ON m.project_id=l.source_project_id AND m.item_id=l.source_item_id
      ${readyFiles} WHERE l.project_id=? AND l.item_id=? AND ${photos}`,
      projectId,
      itemId,
    ),
  ]);
  // Both the local part and any pin's original project must be accessible.
  const row = part.results[0],
    pin = pins.results[0];
  if (!row || (pin && !pin.notesRevision)) throw new ProjectNotFound();
  const { contextRevision, managedSetup, ...item } = decode(row);
  const state = {
    project: { id: projectId, revision: contextRevision },
    items: [item],
    managedSetup: !!managedSetup,
    occurrences: placements.results,
    // Retired drawings remain readable history but cannot be signed off on
    // a prototype order. The scoped gallery excludes drawing media rows.
    activeDrawingIds: local.results
      .filter((m) => m.active && m.role === "drawing" && drawingPdf(m))
      .map((m) => m.file_id),
    ...gallery(local.results),
    libraryLinks: [],
  };
  if (pin) {
    const { partNotes, operationNotes, notesRevision, ...link } = pin;
    const notes = JSON.parse(operationNotes);
    state.libraryLinks.push(link);
    state.manufacturingNotes = {
      [itemId]: {
        partNotes,
        notesRevision,
        ...(Object.keys(notes).length && { operationNotes: notes }),
      },
    };
    state.sourceGallery = {
      project: { id: link.source_project_id },
      ...gallery(source.results),
    };
  }
  return state;
}
