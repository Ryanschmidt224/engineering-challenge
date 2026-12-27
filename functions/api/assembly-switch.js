import { projectTree } from "../../assets/project-tree-model.js";
import { normalizeOccurrence } from "../../assets/project-item-model.js";
import { CommandConflict } from "./project-command.js";
import { engineeringTree } from "./part-composition.js";
import { originalPath, rows, storedBuild } from "./project-state.js";

// A shared assembly may itself be changed in its parent. Editing any of
// its internal positions here would quietly diverge from the frozen BOM.
export async function editableAncestors(db, project, tree, row) {
  const ancestors = tree.path(row).slice(0, -1);
  if (!ancestors.length) return [];
  for (const ancestor of ancestors) {
    const { assemblyBuild, assemblyConfig } = tree.definitions.get(
      ancestor.item_id,
    ).fields;
    if (assemblyBuild || assemblyConfig?.rootId === ancestor.id)
      throw new CommandConflict(
        "Edit the assembly configuration at its original part.",
      );
  }
  if (
    (
      await rows(
        db,
        "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id IN(SELECT value FROM json_each(?)) LIMIT 1",
        project.id,
        JSON.stringify(ancestors.map((a) => a.item_id)),
      )
    ).length
  )
    throw new CommandConflict(
      "Open the original assembly to change its components.",
    );
  return ancestors.map((a) => a.id);
}

function sameMaster(item, master) {
  const build = item.fields.assemblyBuild;
  return build
    ? build.projectId === master.project_id &&
        build.itemId === master.id &&
        build.rootId === master.fields.assemblyConfig.rootId
    : item.project_id === master.project_id && item.id === master.id;
}

function copyRows(originals, old) {
  const ids = new Map(originals.map((r) => [r.id, crypto.randomUUID()]));
  return originals.map((r, index) => ({
    id: ids.get(r.id),
    item_id: r.item_id,
    parent_id: index ? ids.get(r.parent_id) : old.parent_id,
    sort_order: index ? r.sort_order : old.sort_order,
    // New descendants do not inherit another position's job or build notes.
    ...storedBuild(
      normalizeOccurrence({
        quantity: r.quantity,
        unit: r.unit,
        hidden: !!r.hidden,
      }),
    ),
  }));
}

function archive(w, project, tree, members, replacement) {
  const groupId = crypto.randomUUID();
  const root = members[0];
  const details = members.map((row) => {
    const { id, item_id } = row;
    const { name, part_number } = tree.definitions.get(item_id);
    return { id, item_id, name, part_number, path: tree.path(row) };
  });
  w.insert("engine_archive_groups", {
    id: groupId,
    project_id: project.id,
    root_occurrence_id: root.id,
    members: JSON.stringify(details),
    created_at: w.createdAt,
  });
  w.archiveOccurrences(
    members.map((row, i) => ({
      ...row,
      path: JSON.stringify({
        ...originalPath(project, tree.definitions.get(row.item_id)),
        ancestors: details[i].path.slice(0, -1),
        ...(i === 0 && { replacedBy: replacement }),
      }),
    })),
    { groupId, restore: false },
  );
  return { members: details, group_id: groupId };
}

function frozenRows(tree, row) {
  if (!row.removed_at) return tree.subtree(row.id);
  if (!row.archive_group_id)
    throw new CommandConflict("Reopen the assembly to check its components.");
  return engineeringTree(
    [...tree.definitions.values()],
    [...tree.placements.values()],
    row,
  )
    .subtree(row.id)
    .map((r) => tree.placements.get(r.id));
}

// The template includes alternatives and is never a target. Select a real
// configuration definition so stock, releases and operations agree with the
// visible children even when the same assembly appears twice in one machine.
export function assemblySwitchPlan(
  project,
  context,
  old,
  original,
  target,
  localTarget,
  previous,
) {
  const { source, from, to, localId } = context;
  const build = target?.fields.assemblyBuild;
  const master = build && from.definitions.get(build.itemId);
  const config = master?.fields.assemblyConfig;
  const selected = config?.builds.find((b) => b.id === build.buildId);
  const root = selected && from.placements.get(selected.rootId);
  if (
    (!old.parent_id &&
      old.project_id === source.id &&
      old.id === config?.rootId) ||
    !target?.is_assembly ||
    !localTarget?.is_assembly ||
    !original.item.is_assembly ||
    !root ||
    !from.active(root) ||
    root.item_id !== target.id ||
    selected.itemId !== target.id ||
    build.projectId !== source.id ||
    build.rootId !== config.rootId ||
    build.occurrenceId !== root.id ||
    localTarget.fields.assemblyBuild?.buildId !== build.buildId ||
    !sameMaster(original.item, master) ||
    localId === old.item_id
  )
    throw Error("Choose a different configuration of this assembly.");
  const movingMaster = old.project_id === source.id && old.id === config.rootId;
  if (
    old.project_id === source.id &&
    original.item.fields.assemblyBuild?.occurrenceId === old.id
  )
    throw new CommandConflict(
      "Keep the configuration definition in Parts. Switch a position inside an assembly.",
    );
  const retiring = to.subtree(old.id);
  if (retiring.some((r) => r.build_status !== "not_started"))
    throw new CommandConflict(
      "Reset the branch to Not started before changing its configuration.",
    );

  let localRows, restored;
  if (localId) {
    // Only a replacement from this exact position may be reactivated. A
    // user's unrelated archive of the same assembly must stay archived.
    if (previous) {
      restored = frozenRows(to, previous);
      localRows = restored.map((r, i) => ({
        ...r,
        ...(i ? {} : { parent_id: old.parent_id }),
        removed_at: null,
        archive_group_id: null,
      }));
    } else {
      const candidates = [...to.placements.values()].filter(
        (row) => row.item_id === localId,
      );
      const local =
        old.project_id === source.id
          ? root
          : candidates.find(to.active) ||
            candidates.find((r) => r.archive_group_id);
      if (!local)
        throw new CommandConflict(
          "Review the pinned assembly before placing this configuration.",
        );
      localRows = copyRows(frozenRows(to, local), old);
    }
    const retained = [...to.placements.values()].filter(
      (r) => !restored || r.archive_group_id !== previous.archive_group_id,
    );
    projectTree([...to.definitions.values()], [...retained, ...localRows]);
  }

  return {
    retiring,
    localRows,
    sourceRows: localId ? null : from.subtree(root.id),
    write(w, placed, position) {
      const replacement = placed[0];
      let details;
      if (movingMaster) {
        // A master created directly inside a parent may have no standalone
        // placement. Keep that exact tree alive for future design changes.
        w.update(
          "engine_occurrences",
          {
            parent_id: null,
            sort_order: to.placements.size,
            attention: 0,
            attention_note: "",
            hidden: 0,
          },
          { project_id: old.project_id, id: old.id, removed_at: null },
        );
        details = { keptMaster: true };
      } else details = archive(w, project, to, retiring, replacement.id);
      if (restored) {
        w.archiveOccurrences(restored, {
          restore: true,
          groupId: previous.archive_group_id,
        });
        w.update(
          "engine_occurrences",
          { ...position, removed_path: null },
          { project_id: old.project_id, id: replacement.id, item_id: localId },
        );
      } else {
        for (const [i, row] of placed.entries()) {
          w.insert("engine_occurrences", {
            ...row,
            project_id: old.project_id,
            ...(i === 0 && position),
          });
        }
      }
      return {
        ...details,
        replacement: {
          id: replacement.id,
          item_id: replacement.item_id,
          name: build.name,
        },
      };
    },
    title: "Selected assembly configuration",
    type: movingMaster ? "assembly_configuration" : "archived",
  };
}
