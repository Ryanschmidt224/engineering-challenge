// Restricted deletion: current/history references block removal. No history is
// rewritten and no file storage is touched by this command.
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { stepRow } from "./project-instruction-commands.js";
import { storageJSONColumns } from "./project-storage-references.js";
const blocked =
  "Cannot delete because other items or saved revisions use this item. Archive it instead.";
export function unusedStepConditions(projectId, stepId) {
  const clauses = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_records WHERE project_id=? AND step_id=?)",
      values: [projectId, stepId],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND parent_id=?)",
      values: [projectId, stepId],
    },
    {
      sql: "EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND id=? AND json_array_length(photo_ids)=0 AND source_log_id IS NULL)",
      values: [projectId, stepId],
    },
  ];
  for (const [table, columns] of Object.entries(storageJSONColumns)) {
    for (const column of columns) {
      clauses.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} t WHERE t.project_id=? ${table === "steps" ? "AND t.id<>?" : ""} AND t.${column} IS NOT NULL AND (NOT json_valid(t.${column}) OR EXISTS(SELECT 1 FROM json_tree(CASE WHEN json_valid(t.${column}) THEN t.${column} ELSE 'null' END) j WHERE j.type='text' AND j.atom=?)))`,
        values: [projectId, ...(table === "steps" ? [stepId] : []), stepId],
      });
    }
  }
  return clauses;
}
export async function stepDeletePreview(db, project, id) {
  await stepRow(db, project.id, id);
  const conditions = unusedStepConditions(project.id, id);
  const result = await db
    .prepare(
      "SELECT " +
        conditions.map((c) => "(" + c.sql + ")").join(" AND ") +
        " AS allowed",
    )
    .bind(...conditions.flatMap((c) => c.values))
    .first();
  return {
    allowed: !!result.allowed,
    reason: result.allowed ? "" : blocked,
    revision: project.revision,
  };
}
export async function deleteUnusedStep(db, input, project, id, data) {
  const step = await stepRow(db, project.id, id);
  if (data.title !== step.title)
    throw Error("Confirm the exact step title before deleting it.");
  const preview = await stepDeletePreview(db, project, id);
  if (!preview.allowed) throw new CommandConflict(blocked);
  return commitProjectCommand(db, input, (writer) => {
    for (const condition of unusedStepConditions(project.id, id))
      writer.require(condition.sql, ...condition.values);
    writer.deleteUnusedStep(id);
    return { deleted: true, stepId: id };
  });
}
