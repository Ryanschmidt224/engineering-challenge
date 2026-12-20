import { canonicalJSON, CommandConflict } from "./project-command.js";
import { rows, itemDetails } from "./project-state.js";

// A project owns a placement, while its first cross-project use must copy
// the approved design and BOM together. Existing pins are never refreshed.
async function snapshots(db, projectId, ids) {
  const found = await rows(
    db,
    `WITH latest AS (
   SELECT item_id,MAX(json_extract(payload,'$.level')) AS level
   FROM engine_events WHERE project_id=? AND type='part_released' AND item_id IN(SELECT value FROM json_each(?))
   GROUP BY item_id)
   SELECT e.item_id,json_extract(e.payload,'$.snapshot') AS snapshot
   FROM latest l JOIN engine_events e ON e.item_id=l.item_id AND e.project_id=? AND e.type='part_released'
   AND json_extract(e.payload,'$.level')=l.level`,
    projectId,
    JSON.stringify(ids),
    projectId,
  );
  return new Map(found.map((row) => [row.item_id, JSON.parse(row.snapshot)]));
}

export async function pinDefinition(db, projectId, original) {
  const value = (await snapshots(db, projectId, [original.id])).get(
    original.id,
  );
  return value ? { ...value.item, project_id: projectId } : original;
}

export async function pinDesign(db, source, from, originals) {
  const sourceIds = [...new Set(originals.map((row) => row.item_id))];
  const saved = await snapshots(db, source.id, sourceIds);
  const definitions = new Map(),
    selections = new Map(),
    placements = [];
  const replaced = new Set();
  function use(original, part) {
    if (!original || (part && part.item.part_number !== original.part_number))
      throw new CommandConflict(
        "Review the released components before placing this assembly.",
      );
    const item = part?.item || original;
    const previous = definitions.get(item.id);
    const selection = part?.references.selection || null;
    if (
      previous &&
      (canonicalJSON(previous) !== canonicalJSON(item) ||
        (selections.get(item.id) ?? null) !== selection)
    )
      throw new CommandConflict(
        "This assembly uses different versions of one part. Review its components before adding it to this project.",
      );
    definitions.set(item.id, item);
    if (part) selections.set(item.id, selection);
  }
  for (const row of originals) {
    if (replaced.has(row.parent_id)) {
      replaced.add(row.id);
      continue;
    }
    placements.push(row);
    const part = saved.get(row.item_id);
    use(from.definitions.get(row.item_id), part);
    if (!part) continue;
    replaced.add(row.id);
    const ids = new Map([[part.occurrence.id, row.id]]);
    const members = new Map(
      (part.parts || []).map((child) => [
        child.item.id + "/" + child.item.revision_level,
        child,
      ]),
    );
    for (const child of part.composition || []) {
      const component = members.get(
        child.item.id + "/" + child.item.revision_level,
      );
      if (!component || !ids.has(child.parent_id))
        throw new CommandConflict(
          "Review the released assembly structure before placing it.",
        );
      use(from.definitions.get(child.item.id), component);
      const id = crypto.randomUUID();
      ids.set(child.id, id);
      placements.push({
        ...child,
        id,
        item_id: child.item.id,
        parent_id: ids.get(child.parent_id),
      });
    }
  }
  const references = [...selections.values()].filter(Boolean);
  const frozen = new Map();
  if (references.length) {
    const selected = await rows(
      db,
      "SELECT id,snapshot FROM engine_snapshot_values WHERE project_id=? AND kind='selection' AND id IN (SELECT value FROM json_each(?))",
      source.id,
      JSON.stringify(references),
    );
    for (const value of selected) {
      const entry = JSON.parse(value.snapshot);
      frozen.set(value.id, {
        ...entry,
        snapshot: JSON.stringify(entry.snapshot),
        requirements: JSON.stringify(entry.requirements),
      });
    }
  }
  return {
    definitions,
    placements,
    select(id, live) {
      if (!selections.has(id)) return live;
      const ref = selections.get(id);
      if (ref && !frozen.has(ref))
        throw new CommandConflict("A released Workshop selection is missing.");
      return frozen.get(ref);
    },
  };
}

// Engineering details and Workshop facts travel with the pin. Uploads,
// manufacturing, instructions and history remain owned by the original.
export function pinnedDetails(item) {
  const details = itemDetails(item);
  if (details.fields.code?.sources) {
    details.fields.code.sources = details.fields.code.sources.filter(
      (row) => !row.fileId,
    );
    return itemDetails(details);
  }
  return details;
}

// A legacy project might have pinned the same letter before the original
// was edited again. Never infer that it uses the release from the letter alone.
export function matchesPin(localItem, releasedItem) {
  return (
    localItem.revision_level === releasedItem.revision_level &&
    canonicalJSON(itemDetails(localItem)) ===
      canonicalJSON(pinnedDetails(releasedItem))
  );
}
