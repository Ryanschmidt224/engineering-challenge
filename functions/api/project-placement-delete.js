import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { instructionDeletePlan } from "./project-instruction-delete-plan.js";
import { projectReferenceConditions } from "./project-delete-references.js";
import { uuid, ProjectNotFound } from "./project-state.js";
const blocked =
  "Cannot delete because other items or saved revisions use this item. Archive it instead.";
const instructionsBlocked =
  "Cannot delete because this part or its assembly instructions are used elsewhere, including in saved revisions. Archive it instead.";
async function placement(db, project, id) {
  if (!uuid(id)) throw new ProjectNotFound();
  const row = await db
    .prepare(
      "SELECT o.*,i.name FROM engine_occurrences o JOIN engine_items i ON i.project_id=o.project_id AND i.id=o.item_id WHERE o.project_id=? AND o.id=?",
    )
    .bind(project.id, id)
    .first();
  if (!row) throw new ProjectNotFound();
  return row;
}
function jsonConditions(projectId, target, exceptItem = null) {
  return projectReferenceConditions(projectId, target, {
    ignoreItemConfigurations: exceptItem,
  });
}
async function plan(db, project, row) {
  const count = (
    await db
      .prepare(
        "SELECT count(*) AS n FROM engine_occurrences WHERE project_id=? AND item_id=?",
      )
      .bind(project.id, row.item_id)
      .first()
  ).n;
  const eraseDefinition = count === 1;
  const instructions = eraseDefinition
    ? await instructionDeletePlan(db, project, null, { placement: row })
    : null;
  const conditions = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_occurrences WHERE project_id=? AND parent_id=?)",
      values: [project.id, row.id],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_archive_groups WHERE project_id=? AND root_occurrence_id=?)",
      values: [project.id, row.id],
    },
    ...(instructions ? [] : jsonConditions(project.id, row.id)),
  ];
  if (eraseDefinition) {
    for (const table of ["steps", "records", "events", "file_links"]) {
      const ownedIds = instructions?.ids[table] || [];
      conditions.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} WHERE project_id=? AND item_id=? AND id NOT IN(SELECT value FROM json_each(?)))`,
        values: [project.id, row.item_id, JSON.stringify(ownedIds)],
      });
    }
    // A part owns its gallery rows. Shared photo files remain in project storage.
    conditions.push({
      sql: "NOT EXISTS(SELECT 1 FROM engine_media WHERE project_id=? AND item_id=? AND role NOT IN('photo','picture'))",
      values: [project.id, row.item_id],
    });
    conditions.push({
      sql: "NOT EXISTS(SELECT 1 FROM engine_file_links WHERE project_id=? AND configuration_id IN(SELECT id FROM engine_configurations WHERE project_id=? AND item_id=?))",
      values: [project.id, project.id, row.item_id],
    });
    conditions.push(
      ...(instructions
        ? instructions.conditions.map((condition) => ({
            ...condition,
            reason: instructionsBlocked,
          }))
        : jsonConditions(project.id, row.item_id, row.item_id)),
    );
  }
  const result = await db
    .prepare(
      "SELECT CASE " +
        conditions
          .map((c, index) => `WHEN (${c.sql}) IS NOT TRUE THEN ${index}`)
          .join(" ") +
        " END AS blocker",
    )
    .bind(...conditions.flatMap((c) => c.values))
    .first();
  const reason =
    result.blocker === null ? "" : conditions[result.blocker].reason || blocked;
  return {
    allowed: !reason,
    reason,
    eraseDefinition,
    conditions,
    instructions,
  };
}
export async function placementDeletePreview(db, project, id) {
  const row = await placement(db, project, id),
    result = await plan(db, project, row);
  return {
    allowed: result.allowed,
    reason: result.reason,
    eraseDefinition: result.eraseDefinition,
    revision: project.revision,
  };
}
export async function deleteUnusedPlacement(db, input, project, id, data) {
  const row = await placement(db, project, id);
  if (data.title !== row.name)
    throw Error("Confirm the exact item name before deleting it.");
  const result = await plan(db, project, row);
  if (!result.allowed) throw new CommandConflict(result.reason);
  return commitProjectCommand(db, input, (writer) => {
    for (const condition of result.conditions)
      writer.require(condition.sql, ...condition.values);
    if (result.instructions)
      writer.deleteInstructionContents(result.instructions.ids);
    writer.deleteUnusedPlacement(row.id, row.item_id, result.eraseDefinition);
    return {
      deleted: true,
      occurrenceId: row.id,
      itemDeleted: result.eraseDefinition,
    };
  });
}
