import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { instructionDeletePlan } from "./project-instruction-delete-plan.js";
import { projectReferenceConditions } from "./project-delete-references.js";
import { uuid, ProjectNotFound } from "./project-state.js";
const blocked =
  "Cannot delete because this item or its contents are used elsewhere, including in saved revisions. Archive it instead.";
const historyBlocked =
  "This part has saved revisions or history entries. Archive it to keep that history.";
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
      reason:
        "This subassembly contains other placements. Move them out before deleting it, or archive the subassembly.",
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_archive_groups WHERE project_id=? AND root_occurrence_id=?)",
      values: [project.id, row.id],
      reason: "This placement is part of the project's archive history.",
    },
  ];
  if (eraseDefinition) {
    for (const table of ["steps", "records", "events"]) {
      conditions.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} WHERE project_id=? AND item_id=? AND id NOT IN(SELECT value FROM json_each(?)))`,
        values: [
          project.id,
          row.item_id,
          JSON.stringify(instructions.ids[table]),
        ],
        reason: table === "steps" ? blocked : historyBlocked,
      });
    }
    conditions.push(...instructions.conditions);
  } else conditions.push(...projectReferenceConditions(project.id, row.id));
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
