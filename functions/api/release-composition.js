import { requireConcreteAssembly } from "./assembly-routing.js";
import {
  MAX_SUBTREE,
  MAX_TREE_DEPTH,
} from "../../assets/project-tree-model.js";
import { buildDetails, rows } from "./project-state.js";
import { matchesPin } from "./release-pins.js";

// A local child uses its current release. A part from another project keeps
// its exact pin, including a pin that has never been released.
async function targetsFor(db, project, composition) {
  const ids = [...new Set(composition.map((row) => row.item.id))];
  const targets = await rows(
    db,
    `WITH components AS (
       SELECT i.id AS localId, COALESCE(l.source_project_id, i.project_id) AS projectId,
         COALESCE(l.source_item_id, i.id) AS itemId, l.source_revision AS pin,
         json_type(src.fields,'$.assemblyConfig') AS master
       FROM engine_items i LEFT JOIN engine_item_links l
         ON i.project_id=l.project_id AND i.id=l.item_id
       JOIN engine_items src ON src.project_id=COALESCE(l.source_project_id,i.project_id)
         AND src.id=COALESCE(l.source_item_id,i.id)
       WHERE i.project_id=? AND i.id IN (SELECT value FROM json_each(?))
     ), versions AS (
       SELECT c.*, e.id AS releaseId, json_extract(e.payload,'$.level') AS level,
         CASE WHEN c.pin IS NOT NULL THEN json_extract(e.payload,'$.snapshot.item') END AS pinnedItem,
         ROW_NUMBER() OVER (PARTITION BY c.localId ORDER BY json_extract(e.payload,'$.level') DESC, e.id) AS position
       FROM components c LEFT JOIN engine_events e
         ON e.project_id=c.projectId AND e.item_id=c.itemId AND e.type='part_released'
         AND (c.pin IS NULL OR json_extract(e.payload,'$.level')=c.pin)
     ) SELECT * FROM versions WHERE position=1`,
    project.id,
    JSON.stringify(ids),
  );
  return new Map(targets.map((row) => [row.localId, row]));
}

// A released subassembly owns its complete tree. Do not independently select
// newer grandchild revisions or follow changes to its working placements.
export async function freezeComposition(db, project, snapshot) {
  if (!snapshot?.composition?.length) return [];
  const targets = await targetsFor(db, project, snapshot.composition);
  const replaced = new Set(),
    direct = [],
    releases = new Set();
  for (const row of snapshot.composition) {
    if (replaced.has(row.parent_id)) {
      replaced.add(row.id);
      continue;
    }
    const target = targets.get(row.item.id);
    if (!target)
      throw Error("A component changed. Reload the assembly before releasing.");
    requireConcreteAssembly(row.item, target.master);
    direct.push(row);
    if (target.releaseId && target.projectId === project.id) {
      replaced.add(row.id);
      releases.add(target.releaseId);
    }
  }
  const issued = releases.size
    ? await rows(
        db,
        `SELECT id,json_extract(payload,'$.snapshot') AS snapshot,
       json_extract(payload,'$.dependencies') AS dependencies
     FROM engine_events WHERE project_id=? AND type='part_released'
       AND id IN (SELECT value FROM json_each(?))`,
        project.id,
        JSON.stringify([...releases]),
      )
    : [];
  const byRelease = new Map(
    issued.map((row) => [
      row.id,
      {
        snapshot: JSON.parse(row.snapshot),
        dependencies: JSON.parse(row.dependencies),
      },
    ]),
  );
  const root = snapshot.occurrence;
  const placements = new Set([root.id, ...direct.map((row) => row.id)]);
  const paths = new Map([[root.id, direct[0].path.slice(0, -1)]]);
  const dependencies = [],
    composition = [],
    parts = new Map();
  function append(row, definition, target) {
    const parent = paths.get(row.parent_id);
    if (!definition || !target || !parent)
      throw Error(
        "A released component is incomplete. Review its release before continuing.",
      );
    const { format, item, references } = definition;
    if (parent.some((entry) => entry.item_id === item.id))
      throw Error(
        "A released subassembly already includes this assembly. Review the bill of materials.",
      );
    if (
      parent.length >= MAX_TREE_DEPTH ||
      composition.length >= MAX_SUBTREE - 1
    )
      throw Error(
        "The released bill of materials exceeds the assembly size limit.",
      );
    const { id, name, part_number, revision_level, kind } = item;
    const path = [...parent, { id: row.id, item_id: id, name, part_number }];
    paths.set(row.id, path);
    composition.push({
      ...row,
      path,
      item: { id, name, part_number, revision_level },
    });
    const key = JSON.stringify([
      id,
      revision_level,
      target.releaseId,
      references,
    ]);
    if (!parts.has(key))
      parts.set(key, {
        format,
        item,
        references,
        occurrence: {
          id: row.id,
          ...buildDetails(row),
          root: root.root,
          parent_id: row.parent_id,
        },
      });
    dependencies.push({
      projectId: target.projectId,
      itemId: target.itemId,
      occurrenceId: row.id,
      parentId: row.parent_id,
      kind,
      name,
      part_number,
      quantity: row.quantity,
      unit: row.unit,
      level: target.level ?? revision_level,
      releaseId: target.releaseId,
    });
  }
  const drafts = new Map(snapshot.parts.map((part) => [part.item.id, part]));
  for (const row of direct) {
    const target = targets.get(row.item.id);
    if (!replaced.has(row.id)) {
      const draft = drafts.get(row.item.id);
      // A pin created before a first release can share the letter but
      // describe an earlier design. Preserve its facts without claiming
      // that someone approved that version.
      const differs =
        target.pinnedItem &&
        !matchesPin(draft.item, JSON.parse(target.pinnedItem));
      append(row, draft, differs ? { ...target, releaseId: null } : target);
      continue;
    }
    const saved = byRelease.get(target.releaseId);
    if (!saved)
      throw Error("A component release changed. Reload the assembly.");
    const child = saved.snapshot;
    append(row, child, target);
    // The persisted occurrence may have moved into a different parent or
    // this subassembly may appear more than once. Resolve those collisions
    // within this frozen copy without changing the live tree or the child.
    const identities = new Map([[child.occurrence.id, row.id]]);
    const links = new Map(
      saved.dependencies.map((dep) => [dep.occurrenceId, dep]),
    );
    for (const nested of child.composition || []) {
      const id = placements.has(nested.id) ? crypto.randomUUID() : nested.id;
      placements.add(id);
      identities.set(nested.id, id);
      const part =
        child.parts.find(
          (candidate) => candidate.occurrence.id === nested.id,
        ) ??
        child.parts.find(
          (candidate) =>
            candidate.item.id === nested.item.id &&
            candidate.item.revision_level === nested.item.revision_level,
        );
      append(
        { ...nested, id, parent_id: identities.get(nested.parent_id) },
        part,
        links.get(nested.id),
      );
    }
  }
  snapshot.parts = [...parts.values()];
  snapshot.composition = composition;
  return dependencies;
}
