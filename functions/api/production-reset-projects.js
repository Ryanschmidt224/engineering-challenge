import {
  PROJECT_ENGINE_SCHEMA_VERSION,
  projectEngineSchemaReady,
} from "./project-engine-migrations.js";
import { rows, statement } from "./project-state.js";

// Include archived projects, detached originals, the private library and
// project copies. A pending restore or deletion is outside the live workspace.
const scope = `p.owner_id=? AND p.restore_job_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;
const hasPlan = `i.kind='part' AND json_type(i.fields,'$.manufacturing') IS NOT NULL`;
const versions = `SELECT json_group_object(id,revision) FROM (
  SELECT p.id,p.revision FROM engine_projects p WHERE ${scope} ORDER BY p.id)`;

// Only editable data lives in fields.manufacturing (including legacy builds,
// operation progress and previous runs) and overview.manufacturingTemplates.
// Keep occurrence status, assembly steps, release snapshots and receipts intact.
const summary = `SELECT p.id,
  NOT EXISTS(SELECT 1 FROM engine_library_spaces s WHERE s.project_id=p.id) AS listed,
  coalesce(json_array_length(p.overview,'$.manufacturingTemplates'),0) AS templates,
  count(i.id) AS plans,
  coalesce(sum(json_array_length(i.fields,'$.manufacturing.operations')),0) AS operations,
  (SELECT count(*) FROM engine_company_parts c
    JOIN engine_items original ON original.project_id=c.storage_id AND original.id=c.item_id
    WHERE c.storage_id=p.id AND original.kind='part') AS parts,
  (SELECT count(*) FROM engine_files f WHERE f.project_id=p.id) AS files,
  (SELECT count(*) FROM engine_steps s WHERE s.project_id=p.id) AS assemblySteps,
  (SELECT count(*) FROM engine_records r WHERE r.project_id=p.id) AS projectRecords,
  (SELECT count(*) FROM engine_events e WHERE e.project_id=p.id AND e.type='part_released'
    AND json_array_length(e.payload,'$.manufacturing.operations')>0) AS signedReleasesWithManufacturing
  FROM engine_projects p LEFT JOIN engine_items i ON i.project_id=p.id AND ${hasPlan}
  WHERE ${scope} GROUP BY p.id`;

// Prepare only. The caller checks all revisions before admitting the writes
// to its atomic batch. This also detects projects added after the preview.
export async function resetProjects(db, ownerId) {
  if (!(await projectEngineSchemaReady(db)))
    throw Error(
      "Open Projects to finish database setup before resetting manufacturing.",
    );
  // Knowledge and lessons are site-wide and may not be installed yet.
  const optional = new Set(
    (
      await rows(
        db,
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lessons','knowledge_tiles')",
      )
    ).map((row) => row.name),
  );
  const [snapshot, projects] = await db.batch([
    statement(
      db,
      `SELECT (${versions}) AS versions,
      ${optional.has("lessons") ? "(SELECT count(*) FROM lessons)" : "0"} AS lessons,
      ${optional.has("knowledge_tiles") ? "(SELECT count(*) FROM knowledge_tiles)" : "0"} AS knowledgeTiles`,
      ownerId,
    ),
    statement(db, summary, ownerId),
  ]);
  const { versions: expected, lessons, knowledgeTiles } = snapshot.results[0];
  const counts = {
    projectsUpdated: 0,
    manufacturingPlans: 0,
    manufacturingOperations: 0,
    manufacturingTemplates: 0,
    signedReleasesWithManufacturing: 0,
    projects: 0,
    parts: 0,
    files: 0,
    assemblySteps: 0,
    projectRecords: 0,
    lessons,
    knowledgeTiles,
  };
  const revisions = new Map();
  for (const project of projects.results) {
    counts.projects += project.listed;
    counts.parts += project.parts;
    counts.files += project.files;
    counts.assemblySteps += project.assemblySteps;
    counts.projectRecords += project.projectRecords;
    counts.signedReleasesWithManufacturing +=
      project.signedReleasesWithManufacturing;
    counts.manufacturingPlans += project.plans;
    counts.manufacturingOperations += project.operations;
    counts.manufacturingTemplates += project.templates;
    if (project.plans || project.templates)
      revisions.set(project.id, crypto.randomUUID());
  }
  counts.projectsUpdated = revisions.size;
  const statements = [];
  // One set update per table, independent of the number of projects or parts.
  if (counts.manufacturingPlans)
    statements.push([
      `UPDATE engine_items AS i SET fields=json_remove(i.fields,'$.manufacturing')
       WHERE i.project_id IN (SELECT p.id FROM engine_projects p WHERE ${scope}) AND ${hasPlan}`,
      ownerId,
    ]);
  if (revisions.size)
    statements.push([
      `UPDATE engine_projects AS p SET
         overview=CASE WHEN json_type(p.overview,'$.manufacturingTemplates') IS NOT NULL
           THEN json_remove(p.overview,'$.manufacturingTemplates') ELSE p.overview END,
         revision=changes.value
       FROM json_each(?) changes WHERE p.id=changes.key AND ${scope}`,
      JSON.stringify(Object.fromEntries(revisions)),
      ownerId,
    ]);
  return {
    counts,
    statements,
    guard: `((SELECT MAX(version) FROM project_engine_migrations)=? AND (${versions})=?)`,
    values: [PROJECT_ENGINE_SCHEMA_VERSION, ownerId, expected],
  };
}
