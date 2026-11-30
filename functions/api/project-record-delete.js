import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { projectReferenceConditions } from "./project-delete-references.js";
import { uuid, decode, ProjectNotFound } from "./project-state.js";
const blocked =
  "Cannot delete because other entries or saved history use this item.";
async function record(db, project, id) {
  if (!uuid(id)) throw new ProjectNotFound();
  const row = decode(
    await db
      .prepare("SELECT * FROM engine_records WHERE project_id=? AND id=?")
      .bind(project.id, id)
      .first(),
  );
  if (!row) throw new ProjectNotFound();
  return row;
}
function conditions(projectId, id) {
  return [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_records WHERE project_id=? AND parent_record_id=?)",
      values: [projectId, id],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_file_links WHERE project_id=? AND record_id=?)",
      values: [projectId, id],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND source_log_id=?)",
      values: [projectId, id],
    },
    ...projectReferenceConditions(projectId, id, { ignoreRecord: id }),
  ];
}
export async function recordDeletePreview(db, project, id) {
  await record(db, project, id);
  const checks = conditions(project.id, id);
  const result = await db
    .prepare(
      "SELECT " +
        checks.map((c) => "(" + c.sql + ")").join(" AND ") +
        " AS allowed",
    )
    .bind(...checks.flatMap((c) => c.values))
    .first();
  return {
    allowed: !!result.allowed,
    reason: result.allowed ? "" : blocked,
    revision: project.revision,
  };
}
export async function deleteUnusedRecord(db, input, project, id, data) {
  const row = await record(db, project, id);
  if (data.title !== row.title)
    throw Error("Confirm the exact entry title before deleting it.");
  if (!(await recordDeletePreview(db, project, id)).allowed)
    throw new CommandConflict(blocked);
  return commitProjectCommand(db, input, (writer) => {
    for (const c of conditions(project.id, id))
      writer.require(c.sql, ...c.values);
    writer.deleteUnusedRecord(id);
    return { deleted: true, recordId: id };
  });
}
