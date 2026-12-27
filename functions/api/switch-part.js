import { assemblySwitchPlan, editableAncestors } from "./assembly-switch.js";
import { pinDefinition } from "./release-pins.js";
import { MAX_PROJECT_PLACEMENTS } from "../../assets/project-tree-model.js";
import { librarySource, pinComposition } from "./item-library-use.js";
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { captureProjectPart } from "./project-part-snapshot.js";
import {
  addEvent,
  buildDetails,
  decode,
  originalPath,
  ownedProject,
  ownedProjectFilter,
  ProjectNotFound,
  rows,
  statement,
  storedBuild,
  uuid,
} from "./project-state.js";

const part = (item) =>
  item?.kind === "part" && !item.is_tool && !item.is_assembly;
function related(a, b) {
  const family = a.fields.variant?.familyId;
  const basedOn = (result, original) => {
    const input = result.fields.variant?.original;
    return (
      input?.projectId === original.project_id && input.itemId === original.id
    );
  };
  return (
    (uuid(family) && family === b.fields.variant?.familyId) ||
    basedOn(a, b) ||
    basedOn(b, a)
  );
}

// A part may have been linked before its owner enabled configurations. Resolve
// membership from the original without changing the project's pinned design.
async function originalDefinition(db, project, item) {
  const link = await statement(
    db,
    "SELECT source_project_id,source_item_id FROM engine_item_links WHERE project_id=? AND item_id=?",
    project.id,
    item.id,
  ).first();
  if (!link) return { project, item };
  const source = await ownedProject(
    db,
    link.source_project_id,
    project.owner_id,
  );
  const definition = await statement(
    db,
    "SELECT * FROM engine_items WHERE project_id=? AND id=?",
    source.id,
    link.source_item_id,
  ).first();
  if (!definition) throw new ProjectNotFound();
  return { project: source, item: decode(definition) };
}

// A swap, including undo, can only take a placement out of retirement if
// this exact position replaced it. Ordinary archives and identical parts at
// other positions must remain untouched. Follow A -> B -> C back to A too.
function previousPosition(tree, current, itemId, assembly) {
  const prior = new Map();
  for (const row of tree.placements.values()) {
    if (
      !row.removed_at ||
      !!row.archive_group_id !== assembly ||
      !row.removed_path
    )
      continue;
    const next = JSON.parse(row.removed_path)?.replacedBy;
    if (!next) continue;
    if (!prior.has(next)) prior.set(next, []);
    prior.get(next).push(row);
  }
  const queue = new Set([current.id]);
  for (const id of queue) {
    for (const row of prior.get(id) || []) {
      if (row.item_id === itemId) return row;
      queue.add(row.id);
    }
  }
}

// Inventory has a separate writer and is installed lazily. Recheck the same
// open-work guards inside command admission to catch concurrent releases.
async function workGuards(db, project, positions) {
  const installed = new Set(
    (
      await rows(
        db,
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('inventory_records','inventory_routes')",
      )
    ).map((row) => row.name),
  );
  const guard = (table, sql) =>
    installed.has(table)
      ? {
          sql,
          values: [project.owner_id, project.id, JSON.stringify(positions)],
        }
      : {
          sql: "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
          values: [table],
        };
  const checks = [
    guard(
      "inventory_routes",
      `NOT EXISTS(SELECT 1 FROM inventory_routes WHERE owner_id=? AND kind='batches'
      AND json_extract(payload,'$.projectId')=? AND json_extract(payload,'$.occurrenceId') IN (SELECT value FROM json_each(?))
      AND coalesce(json_extract(payload,'$.completedAt'),'')=''
      AND coalesce(json_extract(payload,'$.cancelledAt'),'')='')`,
    ),
    guard(
      "inventory_records",
      `NOT EXISTS(SELECT 1 FROM inventory_records r, json_each(r.payload,'$.lines') l
      WHERE r.owner_id=? AND r.kind='orders' AND json_extract(l.value,'$.projectId')=?
      AND json_extract(l.value,'$.occurrenceId') IN (SELECT value FROM json_each(?))
      AND json_extract(r.payload,'$.status') NOT IN ('received','cancelled')
      AND coalesce(json_extract(l.value,'$.received'),0)<json_extract(l.value,'$.quantity'))`,
    ),
  ];
  if (
    !(await statement(
      db,
      "SELECT 1 WHERE " + checks.map((c) => c.sql).join(" AND "),
      ...checks.flatMap((c) => c.values),
    ).first())
  )
    throw new CommandConflict(
      "Finish or cancel open work and orders for this position before changing the part.",
    );
  return checks;
}

export async function switchPart(db, input, project, data) {
  const context = await librarySource(db, input, project, data, true);
  const { source, from, to, localId, sourceRow, librarySpace } = context;
  const old = to.placements.get(data.occurrenceId);
  if (!old || old.item_id !== data.itemId || !to.active(old))
    throw new ProjectNotFound();
  // A root in private part storage is an original, not a replaceable
  // position. A child can be switched only under its actual assembly.
  if (librarySpace && !old.parent_id)
    throw Error("Choose a component in an assembly.");
  const current = to.definitions.get(old.item_id);
  const sourceItem = from.definitions.get(data.sourceItemId);
  const target = localId
    ? sourceItem
    : await pinDefinition(db, source.id, sourceItem);
  const localTarget = localId ? to.definitions.get(localId) : target;
  const original = await originalDefinition(db, project, current);
  const previous =
    localId && previousPosition(to, old, localId, !!current.is_assembly);
  const ancestors = await editableAncestors(db, project, to, old);
  const assembly = current.is_assembly
    ? assemblySwitchPlan(
        project,
        context,
        old,
        original,
        target,
        localTarget,
        previous,
      )
    : null;
  if (
    !assembly &&
    (![current, target, localTarget, original.item].every(part) ||
      localId === old.item_id ||
      !related(original.item, target))
  )
    throw Error(
      "Choose a different configuration or its corresponding original or modified part.",
    );
  if (
    data.sourceRevision !== undefined &&
    data.sourceRevision !== localTarget.revision_level
  )
    throw new CommandConflict(
      "This part was revised. Reload and review its new revision before using it.",
    );
  if (old.build_status !== "not_started")
    throw new CommandConflict(
      "Reset this position's build status to Not started before changing the part.",
    );
  const plan = current.fields.manufacturing;
  if (
    !plan?.workOrders &&
    plan?.operations?.some(
      (op) => op.progress && op.progress.stage !== "completed",
    )
  )
    throw new CommandConflict(
      "Finish the active operation before changing this part.",
    );
  // Retiring a whole branch affects open jobs against the parent and its
  // inputs. A single set check also keeps wide trees within D1's bind limit.
  const guards = await workGuards(
    db,
    project,
    assembly
      ? [...ancestors, ...assembly.retiring.map((row) => row.id)]
      : [old.id],
  );
  if (!previous && to.placements.size >= MAX_PROJECT_PLACEMENTS)
    throw Error(
      "This project has reached its placement limit. The position was not changed.",
    );
  if (
    data.sourceRevision === undefined &&
    !previous &&
    localTarget.revision_level !== target.revision_level
  )
    throw new CommandConflict(
      "This project uses a different revision of that part. Review the existing placement first.",
    );
  const capture = await captureProjectPart(db, project, current, old);
  const build = buildDetails(old);
  const path = {
    ...originalPath(project, current),
    ancestors: to.path(old).slice(0, -1),
  };
  function write(w, projectId, placed) {
    const row = placed[0];
    for (const check of guards) w.require(check.sql, ...check.values);
    for (const origin of new Set([original.project, source])) {
      if (origin.id === projectId || (!localId && origin.id === source.id))
        continue;
      w.require(
        `EXISTS(SELECT 1 FROM engine_projects p WHERE ${ownedProjectFilter} AND p.revision=?)`,
        origin.id,
        input.actorId,
        origin.revision,
      );
    }
    capture.write(w);
    // Legacy positions may have tied sort values. Re-index those siblings
    // before swapping so a new UUID cannot change their visible order.
    const siblings = to.children.get(old.parent_id).filter(to.active);
    const ties = siblings.some(
      (s) => s.id !== old.id && s.sort_order === old.sort_order,
    );
    if (ties)
      w.reorderOccurrences(
        old.parent_id,
        siblings.map((s) => s.id),
      );
    const position = {
      ...storedBuild(build),
      parent_id: old.parent_id,
      sort_order: ties ? siblings.indexOf(old) : old.sort_order,
    };
    let details;
    if (assembly) details = assembly.write(w, placed, position);
    else {
      w.update(
        "engine_occurrences",
        {
          removed_at: w.createdAt,
          removed_path: JSON.stringify({ ...path, replacedBy: row.id }),
        },
        {
          project_id: projectId,
          id: old.id,
          item_id: current.id,
          removed_at: null,
        },
      );
      if (previous) {
        w.update(
          "engine_occurrences",
          { ...position, removed_at: null, removed_path: null },
          {
            project_id: projectId,
            id: previous.id,
            item_id: localId,
            removed_at: previous.removed_at,
            archive_group_id: null,
          },
        );
      } else {
        w.insert("engine_occurrences", {
          project_id: projectId,
          id: row.id,
          item_id: row.item_id,
          ...position,
        });
      }
    }
    const eventId = addEvent(
      w,
      projectId,
      current.id,
      assembly?.type || "archived",
      assembly?.title || "Replaced part in build",
      {
        ...details,
        occurrence_id: old.id,
        parent_item_id: to.placements.get(old.parent_id)?.item_id || null,
        path,
        snapshot: capture.snapshot,
        source: path.item,
      },
      current.part_number + " → " + localTarget.part_number,
    );
    return { itemId: row.item_id, occurrenceId: row.id, eventId };
  }
  if (localId)
    return commitProjectCommand(db, input, (w) =>
      write(
        w,
        project.id,
        assembly?.localRows || [
          { id: previous?.id || crypto.randomUUID(), item_id: localId },
        ],
      ),
    );
  // The new pin, its frozen engineering record, the old archive and the
  // replacement belong to the same atomic project write.
  return pinComposition(
    db,
    input,
    project,
    context,
    assembly?.sourceRows || [
      sourceRow || { id: crypto.randomUUID(), item_id: target.id },
    ],
    { parentId: old.parent_id, build },
    write,
  );
}
