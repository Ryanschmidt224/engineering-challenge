import { diffCustomItems } from "../../assets/project-item-model.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { libraryRevision } from "./item-library.js";
import { librarySource } from "./item-library-use.js";
import {
  canonicalJSON,
  CommandConflict,
  commitProjectCommand,
} from "./project-command.js";
import { numberPlan } from "./project-part-numbers.js";
import { captureProjectPart } from "./project-part-snapshot.js";
import { outsideProjectConditions } from "./project-placement-contents.js";
import {
  addEvent,
  configurationPlan,
  itemDetails,
  ProjectNotFound,
  statement,
  storedItem,
  uuid,
} from "./project-state.js";

const eligible = (item) =>
  item?.kind === "part" &&
  !item.is_assembly &&
  !item.is_tool &&
  !item.fields.variant &&
  !item.fields.code;

// A separate writer owns flags and transfers. Don't hide responsibility
// history by converting a record which has ever had activity of its own.
async function responsibilityGuard(db, project, itemId) {
  const exists =
    "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='company_activity')";
  if (!(await db.prepare("SELECT 1 WHERE " + exists).first()))
    return { sql: "NOT " + exists, values: [] };
  return {
    sql: `NOT EXISTS(SELECT 1 FROM company_workspaces w
      JOIN company_records r ON r.workspace_id=w.id
      JOIN company_activity a ON a.workspace_id=w.id
      JOIN json_each(a.payload,'$.targets') t ON json_extract(t.value,'$.id')=r.record_id
      WHERE w.administrator_id=? AND json_extract(r.source_key,'$[1]')=?
      AND json_extract(r.source_key,'$[2]')=?)`,
    values: [project.owner_id, project.id, itemId],
  };
}

async function dependencies(db, project, row, original) {
  const pair = [project.id, row.item_id];
  const checks = [
    ...(await outsideProjectConditions(
      db,
      project,
      row,
      JSON.stringify([row.item_id, row.id]),
      true,
    )),
    await responsibilityGuard(db, project, row.item_id),
    {
      sql: `NOT EXISTS(SELECT 1 FROM engine_item_links WHERE (project_id=? AND item_id=?)
        OR (source_project_id=? AND source_item_id=?))`,
      values: [...pair, ...pair],
    },
    {
      sql: `NOT EXISTS(SELECT 1 FROM engine_items d JOIN engine_projects p ON p.id=d.project_id
         WHERE p.owner_id=? AND json_extract(d.fields,'$.variant.original.projectId')=?
         AND json_extract(d.fields,'$.variant.original.itemId')=?)`,
      values: [project.owner_id, ...pair],
    },
    {
      sql: `NOT EXISTS(SELECT 1 FROM engine_selections WHERE (project_id=? AND id=?) OR (project_id=? AND id=?))`,
      values: [...pair, original.project_id, original.id],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND item_id=?)",
      values: pair,
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_file_links WHERE project_id=? AND item_id=? AND active=1)",
      values: pair,
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_media WHERE project_id=? AND item_id=? AND active=1 AND role<>'photo')",
      values: pair,
    },
  ];
  if (
    !(await statement(
      db,
      "SELECT 1 WHERE " + checks.map((c) => c.sql).join(" AND "),
      ...checks.flatMap((c) => c.values),
    ).first())
  )
    throw new CommandConflict(
      "This duplicate has related work, files, ownership history or other dependencies. Review those records before linking.",
    );
  return checks;
}

// Resolve a legacy collision by keeping the local row and placement keys.
// Both IDs can legitimately match the source IDs after a project restore.
export async function linkDuplicate(db, input, project, data) {
  const { itemId, sourceItemId, sourceRevision } = data;
  if (!uuid(itemId) || project.id === data.sourceProjectId)
    throw new ProjectNotFound();
  const numbers = await numberPlan(db, project);
  const { source, from, to, localId, sourceRow } = await librarySource(
    db,
    input,
    project,
    data,
  );
  const local = to.definitions.get(itemId),
    original = from.definitions.get(sourceItemId);
  if (!local || !sourceRow || !from.active(sourceRow))
    throw new ProjectNotFound();
  if (
    sourceRevision !== original.revision_level ||
    data.libraryRevision !== (await libraryRevision(db, input.actorId))
  )
    throw new CommandConflict(
      "The original or project list changed. Refresh and review the parts again.",
    );
  const rows = [...to.placements.values()].filter(
    (row) => row.item_id === itemId,
  );
  if (
    localId ||
    !eligible(local) ||
    !eligible(original) ||
    local.part_number !== original.part_number ||
    rows.length !== 1 ||
    !to.active(rows[0]) ||
    local.fields.manufacturing ||
    local.fields.cad_links?.length
  )
    throw new CommandConflict(
      "Choose a single active duplicate part with the same number and no local manufacturing or CAD setup.",
    );
  // Pins do not own global number reservations. Don't release a prior
  // number that belongs only to the duplicate's frozen history.
  if (
    numbers.existing.some(
      (r) =>
        r.project_id === project.id &&
        r.id === itemId &&
        r.part_number !== local.part_number,
    )
  )
    throw new CommandConflict(
      "The duplicate has a former part number that must stay reserved.",
    );
  const [row] = rows;
  const checks = await dependencies(db, project, row, original);
  const before = itemDetails(local),
    after = itemDetails(original);
  const capture = await captureProjectPart(db, project, local, row);
  const prior = await configurationPlan(db, project, local, row, null);
  const saved =
    canonicalJSON(before) === canonicalJSON(after)
      ? prior
      : await configurationPlan(
          db,
          project,
          { ...local, ...after, revision_level: sourceRevision },
          row,
          null,
        );
  const summary = `${local.name} (Rev ${revisionLetter(local.revision_level)}) → ${source.name} · ${original.name} (Rev ${revisionLetter(sourceRevision)})`;
  return commitProjectCommand(db, input, (w) => {
    numbers.guard(w);
    for (const c of checks) w.require(c.sql, ...c.values);
    capture.write(w);
    prior.write(w);
    w.update(
      "engine_items",
      { ...storedItem(after), revision_level: sourceRevision },
      { project_id: project.id, id: itemId },
    );
    w.insert("engine_item_links", {
      project_id: project.id,
      item_id: itemId,
      source_project_id: source.id,
      source_item_id: sourceItemId,
      source_revision: sourceRevision,
    });
    saved.write(w);
    const eventId = addEvent(
      w,
      project.id,
      itemId,
      "part_linked",
      "Linked to original part",
      {
        before: prior.id,
        after: saved.id,
        occurrence_id: row.id,
        snapshot: capture.snapshot,
        source: {
          id: itemId,
          name: local.name,
          part_number: local.part_number,
        },
        original: {
          projectId: source.id,
          itemId: sourceItemId,
          revision: sourceRevision,
        },
        changes: diffCustomItems(before, after),
      },
      summary,
    );
    return { itemId, occurrenceId: row.id, configurationId: saved.id, eventId };
  });
}
