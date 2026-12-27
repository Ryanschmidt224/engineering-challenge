import { partStoreSQL } from "./part-storage.js";
import { prepareComponentParent } from "./component-parent.js";
import { pinDefinition, pinDesign, pinnedDetails } from "./release-pins.js";
import {
  normalizeOccurrence,
  projectNumberKey,
} from "../../assets/project-item-model.js";
import { projectTree } from "../../assets/project-tree-model.js";
import {
  canonicalJSON,
  CommandConflict,
  commitProjectCommand,
} from "./project-command.js";
import { localPartNumberReservations } from "./project-part-numbers.js";
import {
  loadProjectTree,
  parentPlacement,
  placeExisting,
} from "./project-placements.js";
import {
  configurationPlan,
  decode,
  itemDetails,
  ownedProject,
  ownedProjectFilter,
  ProjectNotFound,
  statement,
  storedBuild,
  storedItem,
  uuid,
} from "./project-state.js";

function placement(tree, itemId, occurrenceId) {
  if (!tree.definitions.has(itemId)) throw new ProjectNotFound();
  if (occurrenceId != null) {
    const row = tree.placements.get(occurrenceId);
    if (row?.item_id !== itemId) throw new ProjectNotFound();
    return row;
  }
  const choices = [...tree.placements.values()]
    .filter((row) => row.item_id === itemId)
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
  return choices.find(tree.active) || choices[0];
}

function composition(tree, itemId, root) {
  if (!root) return [{ id: crypto.randomUUID(), item_id: itemId }];
  if (tree.active(root)) return tree.subtree(root.id);
  // Reconstruct only the members archived together. An earlier, separate
  // archive below this assembly must stay out of the new build.
  const rows = [...tree.placements.values()].map((row) => {
    if (row.id === root.id)
      return { ...row, parent_id: null, removed_at: null };
    if (root.archive_group_id && row.archive_group_id === root.archive_group_id)
      return { ...row, removed_at: null };
    return row;
  });
  return projectTree([...tree.definitions.values()], rows).subtree(root.id);
}

function placementsForBuild(tree, originals, data, itemIds) {
  const parent = parentPlacement(tree, data.parentId);
  const ids = new Map(originals.map((row) => [row.id, crypto.randomUUID()]));
  return originals.map((row, index) => ({
    id: ids.get(row.id),
    item_id: itemIds ? itemIds.get(row.item_id) : row.item_id,
    parent_id: index ? ids.get(row.parent_id) : parent,
    sort_order: index ? row.sort_order : tree.placements.size,
    ...storedBuild(
      normalizeOccurrence(
        index
          ? { quantity: row.quantity, unit: row.unit, hidden: !!row.hidden }
          : data.build,
      ),
    ),
  }));
}

function writePlacements(w, projectId, rows) {
  for (const row of rows)
    w.insert("engine_occurrences", { ...row, project_id: projectId });
  return {
    itemId: rows[0].item_id,
    occurrenceId: rows[0].id,
    placed: rows.length,
  };
}

function pinnedSelection(row, projectId, id) {
  const selection = decode(row);
  const { snapshot } = selection;
  if (snapshot.documents)
    snapshot.documents = snapshot.documents.filter((doc) => !doc.file_id);
  for (const field of snapshot.fields || [])
    if (field.evidence?.document) delete field.evidence.document.fileId;
  return { ...selection, project_id: projectId, id };
}

// Plan pins without committing so that publishing a parent and resolving
// all of its nested choices is one revision-checked transaction.
export async function prepareCompositionPins(
  db,
  input,
  project,
  context,
  originals,
  pending = new Map(),
) {
  const { source, from, to, links } = context;
  const design = await pinDesign(db, source, from, originals);
  originals = design.placements;
  const sourceIds = [...design.definitions.keys()];
  // Flatten a reused descendant to its canonical original. A link to
  // another link would invent a second identity and break Where used.
  const inherited = new Map();
  const nested = sourceIds.filter((id) => context.linked.has(id));
  if (nested.length) {
    const found = await statement(
      db,
      `SELECT l.*,target.item_id AS local_id,target.source_revision AS local_level
      FROM engine_item_links l JOIN engine_part_keys k
      ON k.project_id=l.project_id AND k.item_id=l.item_id AND k.owner_id=?
      LEFT JOIN engine_item_links target ON target.project_id=? AND target.source_project_id=l.source_project_id
      AND target.source_item_id=l.source_item_id
      WHERE l.project_id=? AND l.item_id IN (SELECT value FROM json_each(?))`,
      input.actorId,
      project.id,
      source.id,
      JSON.stringify(nested),
    ).all();
    if (found.results.length !== nested.length)
      throw new CommandConflict(
        "Reopen the assembly to review its shared components.",
      );
    for (const link of found.results) {
      inherited.set(link.item_id, link);
      const originalHere = link.source_project_id === project.id;
      const local = originalHere ? link.source_item_id : link.local_id;
      if (local)
        links.set(link.item_id, {
          item_id: local,
          source_revision: originalHere
            ? to.definitions.get(local)?.revision_level
            : link.local_level,
        });
    }
  }
  const existing = sourceIds
    .filter((id) => links.has(id))
    .map((id) => links.get(id).item_id);
  const [reserved, selections, localSelections, configurations] =
    await db.batch([
      localPartNumberReservations(db, project.id),
      statement(
        db,
        "SELECT * FROM engine_selections WHERE project_id=? AND id IN(SELECT value FROM json_each(?))",
        source.id,
        JSON.stringify(sourceIds),
      ),
      statement(
        db,
        "SELECT * FROM engine_selections WHERE project_id=? AND id IN(SELECT value FROM json_each(?))",
        project.id,
        JSON.stringify(existing),
      ),
      statement(
        db,
        "SELECT id,item_id,fingerprint FROM engine_configurations WHERE project_id=? AND item_id IN(SELECT value FROM json_each(?))",
        project.id,
        JSON.stringify(existing),
      ),
    ]);
  const used = new Set(
    reserved.results.map((row) => projectNumberKey(row.part_number.trim())),
  );
  const sourceSelections = new Map(
    selections.results.map((row) => [row.id, row]),
  );
  const selected = new Map(
    localSelections.results.map((row) => [row.id, decode(row)]),
  );
  const ids = new Map(),
    pins = [];
  for (const sourceId of sourceIds) {
    const original = design.definitions.get(sourceId);
    const link = links.get(sourceId);
    // Several nested configurations can bring the same purchased part
    // into one command. Share the definition while keeping every placement.
    const origin = inherited.get(sourceId);
    const identity =
      (origin?.source_project_id ?? source.id) +
      "/" +
      (origin?.source_item_id ?? sourceId);
    const earlier = pending.get(identity);
    const id = link?.item_id || earlier?.id || crypto.randomUUID();
    ids.set(sourceId, id);
    const details = pinnedDetails(original);
    const selectedRow = design.select(sourceId, sourceSelections.get(sourceId));
    const selection = selectedRow
      ? pinnedSelection(selectedRow, project.id, id)
      : null;
    if (link) {
      const local = to.definitions.get(id);
      // Ordinary edits may change engineering fields without a revision bump.
      if (
        !local ||
        link.source_revision !== original.revision_level ||
        canonicalJSON(itemDetails(local)) !== canonicalJSON(details) ||
        canonicalJSON(selected.get(id) || null) !== canonicalJSON(selection)
      )
        throw new CommandConflict(
          "This project already uses a different version of " +
            original.part_number +
            ". Review its original before adding the assembly.",
        );
      continue;
    }
    if (earlier) {
      if (
        earlier.original.revision_level !== original.revision_level ||
        canonicalJSON(earlier.details) !== canonicalJSON(details) ||
        canonicalJSON(earlier.selection) !== canonicalJSON(selection)
      )
        throw new CommandConflict(
          "Review the two versions of " +
            details.part_number +
            " before publishing the assembly.",
        );
      continue;
    }
    const key = projectNumberKey(details.part_number);
    if (used.has(key))
      throw new CommandConflict(
        "Part number " +
          details.part_number +
          " is already reserved in this project. Use the existing item or choose another project.",
      );
    used.add(key);
    if (selection) selected.set(id, selection);
    pins.push({
      id,
      original,
      details,
      selection,
      origin,
    });
    pending.set(identity, pins.at(-1));
  }

  function writePins(w) {
    w.require(
      `EXISTS(SELECT 1 FROM engine_projects p WHERE ${ownedProjectFilter} AND p.revision=?)`,
      source.id,
      input.actorId,
      source.revision,
    );

    for (const { id, original, details, selection, origin } of pins) {
      w.insert("engine_items", {
        id,
        project_id: project.id,
        ...storedItem(details),
        revision_level: original.revision_level,
        created_at: w.createdAt,
      });
      w.insert("engine_item_links", {
        project_id: project.id,
        item_id: id,
        source_project_id: origin?.source_project_id ?? source.id,
        source_item_id: origin?.source_item_id ?? original.id,
        source_revision: original.revision_level,
      });
      if (selection)
        w.insert("engine_selections", {
          ...selection,
          snapshot: JSON.stringify(selection.snapshot),
          requirements: JSON.stringify(selection.requirements),
        });
    }
  }
  return { originals, ids, selected, pins, configurations, writePins };
}

export async function pinComposition(
  db,
  input,
  project,
  context,
  components,
  data,
  write = writePlacements,
) {
  const { to } = context;
  const { originals, ids, selected, pins, configurations, writePins } =
    await prepareCompositionPins(db, input, project, context, components);
  const promote = await prepareComponentParent(db, to, project, data);
  const rows = placementsForBuild(to, originals, data, ids);
  const tree = projectTree(
    [
      ...to.definitions.values(),
      ...pins.map(({ id, details }) => ({ id, ...details })),
    ],
    [...to.placements.values(), ...rows],
  );
  // Plan the entire configuration against the proposed tree, including
  // repeated children, before admitting a single atomic project command.
  const cache = {
    tree,
    plans: new Map(),
    selections: selected,
    files: new Map(),
    configurations: new Map(
      configurations.results.map((row) => [
        row.item_id + ":" + row.fingerprint,
        row,
      ]),
    ),
  };
  const configuration = await configurationPlan(
    db,
    project,
    tree.definitions.get(rows[0].item_id),
    rows[0],
    null,
    { cache },
  );
  return commitProjectCommand(db, input, (w) => {
    promote?.(w);
    writePins(w);
    const result = write(w, project.id, rows);
    configuration.write(w);
    return { ...result, configurationId: configuration.id };
  });
}

export async function librarySource(
  db,
  input,
  project,
  data,
  switching = false,
) {
  const { sourceProjectId, sourceItemId, sourceOccurrenceId } = data;
  if (
    project.id !== input.projectId ||
    project.owner_id !== input.actorId ||
    !uuid(sourceItemId)
  )
    throw new ProjectNotFound();
  const sameProject = project.id === sourceProjectId;
  const source = sameProject
    ? project
    : await ownedProject(db, sourceProjectId, input.actorId);
  const [space, references, localLinks] = await db.batch([
    statement(
      db,
      `SELECT 1 FROM engine_projects p WHERE p.id=? AND ${partStoreSQL()}`,
      project.id,
    ),
    statement(
      db,
      "SELECT item_id FROM engine_item_links WHERE project_id=?",
      source.id,
    ),
    statement(
      db,
      "SELECT * FROM engine_item_links WHERE project_id=? AND source_project_id=?",
      project.id,
      source.id,
    ),
  ]);
  if (
    !sameProject &&
    !switching &&
    space.results.length &&
    !(data.parentId && data.autoAssembly === true)
  )
    throw Error("Choose a parent part for this component.");
  const linked = new Set(references.results.map((row) => row.item_id));
  if (linked.has(sourceItemId))
    throw Error("Choose the original item from the library.");
  const from = await loadProjectTree(db, source.id);
  const sourceRow = placement(from, sourceItemId, sourceOccurrenceId);
  const to = sameProject ? from : await loadProjectTree(db, project.id);
  const links = new Map(
    localLinks.results.map((row) => [row.source_item_id, row]),
  );
  const localId = sameProject ? sourceItemId : links.get(sourceItemId)?.item_id;
  return {
    source,
    from,
    to,
    links,
    linked,
    localId,
    sourceRow,
    librarySpace: !!space.results.length,
  };
}

// Prefill the same definition that a first placement would actually use.
// Only the original unshared draft in Parts can be edited while placing it.
export async function placementItem(db, project, itemId) {
  if (!uuid(itemId)) throw new ProjectNotFound();
  const [source, occurrences, selections] = await db.batch([
    statement(
      db,
      `SELECT i.*,
      (${partStoreSQL()}
        AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=i.project_id AND source_item_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM engine_events WHERE project_id=i.project_id AND item_id=i.id
          AND type IN ('part_released','part_release_imported'))) AS standaloneDraft
      FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
      WHERE i.project_id=? AND p.revision=? AND i.id=? AND i.kind='part'
        AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=i.project_id AND item_id=i.id)`,
      project.id,
      project.revision,
      itemId,
    ),
    statement(
      db,
      "SELECT id,item_id FROM engine_occurrences WHERE project_id=? AND item_id=? ORDER BY id",
      project.id,
      itemId,
    ),
    statement(
      db,
      "SELECT id FROM engine_selections WHERE project_id=? AND id=?",
      project.id,
      itemId,
    ),
  ]);
  if (!source.results.length) throw new ProjectNotFound();
  const { standaloneDraft, ...item } = decode(source.results[0]);
  return {
    project: { id: project.id, revision: project.revision },
    items: [await pinDefinition(db, project.id, item)],
    editable:
      !!standaloneDraft &&
      !project.archived_at &&
      !item.is_assembly &&
      !item.fields.variant &&
      !selections.results.length,
    occurrences: occurrences.results,
    selections: selections.results,
  };
}

export async function useLibraryItem(db, input, project, data) {
  const context = await librarySource(db, input, project, data);
  const { source, from, to, localId, sourceRow } = context;
  if (
    data.placementSourceRevision !== undefined &&
    data.placementSourceRevision !== source.revision
  )
    throw new CommandConflict(
      "The source part changed. Reopen Add to project and review its details.",
    );
  const sameProject = project.id === source.id;
  if (localId) {
    const local = sameProject ? sourceRow : placement(to, localId);
    if (local && to.active(local))
      return placeExisting(db, input, project, localId, {
        ...data,
        sourceOccurrenceId: local.id,
      });
    const promote = await prepareComponentParent(db, to, project, data);
    const rows = placementsForBuild(to, composition(to, localId, local), data);
    projectTree(
      [...to.definitions.values()],
      [...to.placements.values(), ...rows],
    );
    return commitProjectCommand(db, input, (w) => {
      promote?.(w);
      return writePlacements(w, project.id, rows);
    });
  }
  const originals = composition(from, data.sourceItemId, sourceRow);
  return pinComposition(db, input, project, context, originals, data);
}
