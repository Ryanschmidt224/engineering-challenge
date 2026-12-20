import { projectNumber } from "../../assets/project-identity.js";
import {
  allocatePartNumber,
  diffCustomItems,
  projectNumberKey,
} from "../../assets/project-item-model.js";
import { usesExtendedNumbers } from "../../assets/project-numbering.js";
import { summaryAssembly } from "../../assets/project-root-view.js";
import { projectTree } from "../../assets/project-tree-model.js";
import {
  CommandConflict,
  canonicalJSON,
  commitProjectCommand,
} from "./project-command.js";
import { numberPlan } from "./project-part-numbers.js";
import {
  addEvent,
  configurationPlan,
  decode,
  itemDetails,
  statement,
  unchangedProject,
} from "./project-state.js";

function preferredNumber(item, oldPrefix, numbering) {
  if (!item.part_number.toUpperCase().startsWith(oldPrefix.toUpperCase()))
    return null;
  const suffix = item.part_number.slice(oldPrefix.length);
  if (!/^\d+$/.test(suffix)) return null;
  const n = Number(suffix),
    start = numbering.extended ? 1000 : 100;
  if (
    !Number.isSafeInteger(n) ||
    n === 0 ||
    (item.is_assembly ? n >= start : n < start)
  )
    return null;
  return numbering.prefix + String(n).padStart(numbering.digits, "0");
}

// Reserve every matching suffix before assigning numbers to the remaining
// definitions. An early manual number must not consume another item's suffix.
function assignments(items, main, oldPrefix, numbering, reservations) {
  const used = new Set(reservations.map(projectNumberKey));
  const assigned = new Map();
  for (const item of items) {
    const preferred =
      item === main
        ? allocatePartNumber(numbering, reservations, true, "main")
        : preferredNumber(item, oldPrefix, numbering);
    if (!preferred || used.has(projectNumberKey(preferred))) continue;
    assigned.set(item.id, preferred);
    used.add(projectNumberKey(preferred));
    reservations.push(preferred);
  }
  return items.map((item) => {
    let to = assigned.get(item.id);
    if (!to) {
      to = allocatePartNumber(numbering, reservations, item.is_assembly);
      reservations.push(to);
    }
    return { itemId: item.id, name: item.name, from: item.part_number, to };
  });
}

async function plan(db, project) {
  if (!projectNumber(project)) throw Error("A project number is required.");
  const id = project.id,
    prefix = projectNumber(project) + "-",
    extended = usesExtendedNumbers(project),
    digits = extended ? 4 : 3,
    numbering = { prefix, digits, extended };
  const numbers = await numberPlan(db, project);
  const [space, definitions, placements] = await db.batch([
    statement(db, "SELECT 1 FROM engine_library_spaces WHERE project_id=?", id),
    statement(
      db,
      `SELECT i.*,
      EXISTS(SELECT 1 FROM engine_events WHERE project_id=i.project_id AND item_id=i.id AND type='part_released') AS released,
      EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=i.project_id AND item_id=i.id) AS linked,
      EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=i.project_id AND source_item_id=i.id) AS shared
      FROM engine_items i WHERE i.project_id=? ORDER BY i.created_at,i.id`,
      id,
    ),
    statement(
      db,
      "SELECT * FROM engine_occurrences WHERE project_id=? ORDER BY id",
      id,
    ),
  ]);
  if (space.results.length)
    throw Error("Choose a project outside the general item library.");
  const items = definitions.results.map(decode),
    tree = projectTree(items, placements.results),
    active = new Map(),
    candidates = [],
    skipped = [];
  for (const row of tree.placements.values())
    if (tree.active(row) && !active.has(row.item_id))
      active.set(row.item_id, row);
  for (const item of items) {
    const number = item.part_number;
    let reason;
    if (!active.has(item.id)) reason = "Archived";
    else if (item.released) reason = "Released";
    else if (item.linked || item.shared) reason = "Shared across projects";
    else if (/^IT\d+$/i.test(number)) reason = "General numbering";
    else if (number.toUpperCase().startsWith(prefix))
      reason = "Already numbered";
    if (reason) skipped.push({ name: item.name, number, reason });
    else candidates.push(item);
  }
  const changes = assignments(
    candidates,
    summaryAssembly(tree)?.item,
    project.prefix,
    numbering,
    [
      ...numbers.existing.map((row) => row.part_number),
      ...items.map((item) => item.part_number),
    ],
  );
  for (const { itemId, to } of changes) numbers.checkNumber(to, itemId);
  return {
    preview: {
      prefix,
      previousPrefix: project.prefix,
      revision: project.revision,
      changes,
      skipped,
    },
    digits,
    numbers,
    tree,
    active,
  };
}

export async function renumberPreview(db, project) {
  return (await plan(db, project)).preview;
}

// Two complete trees keep assembly evidence coherent. Both share the same
// configuration cache so unchanged children are inserted at most once.
async function evidence(db, project, { preview, tree, active }) {
  if (!preview.changes.length) return [];
  const [selections, files, configurations] = await db.batch([
    statement(
      db,
      "SELECT * FROM engine_selections WHERE project_id=?",
      project.id,
    ),
    statement(
      db,
      `SELECT l.item_id,f.* FROM engine_file_links l JOIN engine_files f ON f.project_id=l.project_id AND f.id=l.file_id
      WHERE l.project_id=? AND l.active=1 AND l.item_id IS NOT NULL AND f.state='ready'`,
      project.id,
    ),
    statement(
      db,
      "SELECT id,item_id,fingerprint FROM engine_configurations WHERE project_id=?",
      project.id,
    ),
  ]);
  const cache = {
    tree,
    plans: new Map(),
    selections: new Map(selections.results.map((row) => [row.id, decode(row)])),
    files: new Map(files.results.map((row) => [row.item_id, row])),
    configurations: new Map(
      configurations.results.map((row) => [
        row.item_id + ":" + row.fingerprint,
        row,
      ]),
    ),
  };
  const updated = new Map(tree.definitions);
  for (const { itemId, to } of preview.changes)
    updated.set(itemId, { ...updated.get(itemId), part_number: to });
  const next = { ...cache, tree: { ...tree, definitions: updated } };
  const snapshot = (itemId, context) =>
    configurationPlan(
      db,
      project,
      context.tree.definitions.get(itemId),
      active.get(itemId),
      cache.files.get(itemId) || null,
      { cache: context },
    );
  const events = [];
  for (const change of preview.changes) {
    const before = await snapshot(change.itemId, cache),
      after = await snapshot(change.itemId, next);
    events.push({ change, before, after });
  }
  return events;
}

export async function renumberProject(db, input, project, body) {
  const review = await plan(db, project);
  const { prefix, previousPrefix, changes } = review.preview;
  if (
    body.prefix !== prefix ||
    body.previousPrefix !== previousPrefix ||
    !Array.isArray(body.changes) ||
    canonicalJSON(body.changes) !== canonicalJSON(changes)
  )
    throw new CommandConflict(
      "The numbers changed. Review the current list before applying.",
    );
  if (
    !changes.length &&
    previousPrefix === prefix &&
    project.digits === review.digits
  )
    return unchangedProject(db, project, input);
  const events = await evidence(db, project, review);
  return commitProjectCommand(db, input, (writer) => {
    review.numbers.guard(writer);
    writer.update(
      "engine_projects",
      { prefix, digits: review.digits },
      { id: project.id, owner_id: project.owner_id },
    );
    if (changes.length) writer.renumberItems(changes);
    for (const { change, before, after } of events) {
      before.write(writer);
      after.write(writer);
      addEvent(
        writer,
        project.id,
        change.itemId,
        "part_renumbered",
        "Part number changed",
        {
          before: before.id,
          after: after.id,
          changes: diffCustomItems(
            itemDetails(before.snapshot.item),
            itemDetails(after.snapshot.item),
          ),
          source: {
            id: change.itemId,
            name: change.name,
            part_number: change.from,
          },
        },
        change.from + " → " + change.to,
      );
    }
    return { prefix, changed: changes.length };
  });
}
