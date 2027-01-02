import { originalNumbers } from "./retired-numbers.js";
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import {
  placementContents,
  outsideProjectConditions,
  removePartOverview,
} from "./project-placement-contents.js";
import {
  contentReferenceConditions,
  projectReferenceConditions,
} from "./project-delete-references.js";
import { uuid, ProjectNotFound } from "./project-state.js";
const blocked =
  "Cannot delete because this item or its contents are used elsewhere, including in saved revisions. Archive it instead.";
const dependencyReasons = {
  items:
    "Another part links to this item in Part details. Remove the link first or archive this part.",
  configurations:
    "Another part or assembly has a saved configuration that uses this part. Archive this part to keep the connection.",
  events:
    "Another part’s history or saved revisions refer to this part. Archive this part to keep the connection.",
  snapshot_values:
    "Another saved revision uses this part or its history. Archive the part to keep the revision intact.",
  archive_groups: "This placement belongs to a shared archive group.",
  records: "Another log entry refers to this part or its contents.",
};
async function placement(db, project, id) {
  if (!uuid(id)) throw new ProjectNotFound();
  const row = await db
    .prepare(
      `SELECT o.*, i.name, i.part_number, i.is_assembly, c.part_id,
        EXISTS(SELECT 1 FROM engine_item_links l WHERE l.project_id=i.project_id AND l.item_id=i.id) AS linked,
        EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=o.project_id) AS standalone
       FROM engine_occurrences o
       JOIN engine_items i ON i.project_id=o.project_id AND i.id=o.item_id
       LEFT JOIN engine_company_parts c ON c.storage_id=o.project_id AND c.item_id=o.item_id
       WHERE o.project_id=? AND o.id=?`,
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
  const contents = eraseDefinition
    ? await placementContents(db, project.id, row)
    : null;
  const conditions = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_occurrences WHERE project_id=? AND parent_id=?)",
      values: [project.id, row.id],
      reason:
        "This subassembly contains other placements. Move them out before deleting it, or archive the subassembly.",
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_archive_groups WHERE project_id=? AND root_occurrence_id=? AND id NOT IN(SELECT value FROM json_each(?)))",
      values: [
        project.id,
        row.id,
        JSON.stringify(contents?.archive_groups || []),
      ],
      reason:
        "This placement is part of a shared archive. Keep it with its archive group.",
    },
  ];
  const targets = JSON.stringify(
    contents ? [...new Set(Object.values(contents).flat())] : [row.id],
  );
  conditions.push(
    ...(await outsideProjectConditions(
      db,
      project,
      row,
      targets,
      eraseDefinition,
    )),
  );
  if (contents) {
    conditions.push(
      {
        sql: "NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=? AND source_item_id=?)",
        values: [project.id, row.item_id],
        reason:
          "Another project uses this item. Remove its linked placements before deleting the last placement here.",
      },
      {
        sql: "NOT EXISTS(SELECT 1 FROM engine_occurrences WHERE project_id=? AND id<>? AND archive_group_id IN(SELECT value FROM json_each(?)))",
        values: [project.id, row.id, JSON.stringify(contents.archive_groups)],
        reason: "Another placement uses this archive group.",
      },
      {
        sql: `NOT EXISTS(SELECT 1 FROM engine_items d JOIN engine_projects p ON p.id=d.project_id
         WHERE p.owner_id=? AND json_extract(d.fields,'$.variant.original.projectId')=?
         AND json_extract(d.fields,'$.variant.original.itemId')=?)`,
        values: [project.owner_id, project.id, row.item_id],
        reason:
          "A modification uses this original part. Archive it to keep the relationship.",
      },
      ...contentReferenceConditions(project.id, contents, targets, {
        projectOnly: true,
      }),
    );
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
  const blocker = conditions[result.blocker];
  const reason =
    result.blocker === null
      ? ""
      : blocker?.reason || dependencyReasons[blocker?.table] || blocked;
  return {
    allowed: !reason,
    reason,
    eraseDefinition,
    conditions,
    contents,
  };
}
export async function placementDeletePreview(db, project, id) {
  const row = await placement(db, project, id),
    result = await plan(db, project, row);
  return {
    allowed: result.allowed,
    reason: result.reason,
    eraseDefinition: result.eraseDefinition,
    historyCount: result.contents?.events.length ?? 0,
    partNumber: row.part_number,
    revision: project.revision,
  };
}
export async function deleteUnusedPlacement(db, input, project, id, data) {
  const row = await placement(db, project, id);
  if (data.title !== row.name)
    throw Error("Confirm the exact item name before deleting it.");
  const result = await plan(db, project, row);
  if (!result.allowed) throw new CommandConflict(result.reason);
  if (
    Object.hasOwn(data, "partId") &&
    (!row.standalone ||
      !row.part_id ||
      data.partId !== row.part_id ||
      !result.eraseDefinition ||
      row.parent_id ||
      row.removed_at)
  ) {
    throw new CommandConflict(
      "The selected part no longer has a single independent placement.",
    );
  }
  const retire =
    result.eraseDefinition && !row.linked
      ? await originalNumbers(db, project, row)
      : [];
  return commitProjectCommand(db, input, (writer) => {
    if (retire.length) writer.retireNumbers(retire);
    for (const condition of result.conditions)
      writer.require(condition.sql, ...condition.values);
    if (result.contents) removePartOverview(writer, project, row.item_id);
    writer.deleteUnusedPlacement(row.id, row.item_id, result.contents);
    return {
      deleted: true,
      occurrenceId: row.id,
      itemDeleted: result.eraseDefinition,
    };
  });
}
