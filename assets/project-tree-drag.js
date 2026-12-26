import {
  placementMovePlan,
  treeSelectionRoots,
  validatePlacementPositions,
} from "./project-tree-model.js";

// Every drop maps to one guarded command.
export function treeDropPlan(tree, sourceId, targetId, position = "inside") {
  const batch = Array.isArray(sourceId),
    source = batch ? null : tree.placements.get(sourceId),
    target = targetId ? tree.placements.get(targetId) : null;
  if (
    (!batch && (!source || !tree.active(source))) ||
    (targetId && (!target || !tree.active(target)))
  )
    throw Error("Choose an active component.");
  if (batch ? sourceId.includes(targetId) : sourceId === targetId) return null;
  if (position === "inside") {
    if (target && !tree.definitions.get(target.item_id).is_assembly)
      throw Error("Drop inside a subassembly or onto the root.");
    const parentId = target?.id || null;
    if (batch)
      return placementMovePlan(tree, sourceId, parentId).moved
        ? {
            path: "/occurrences/move",
            method: "POST",
            data: { ids: sourceId, parentId },
          }
        : null;
    if ((source.parent_id || null) === parentId) return null;
    const siblings = (tree.children.get(parentId) || []).filter(tree.active);
    const sortOrder =
      Math.max(-1, ...siblings.map((row) => row.sort_order)) + 1;
    validatePlacementPositions(tree, [{ id: sourceId, parentId, sortOrder }]);
    return {
      path: "/occurrences/" + sourceId,
      method: "PATCH",
      data: { parentId, sortOrder },
    };
  }
  const moving = batch ? treeSelectionRoots(tree, sourceId) : [source];
  const parentId = target?.parent_id || null;
  if (!target || !["before", "after"].includes(position))
    throw Error("Choose a position beside an active component.");
  const selected = new Set(moving.map((row) => row.id));
  const ids = (tree.children.get(parentId) || [])
    .filter(tree.active)
    .map((row) => row.id);
  const next = ids.filter((id) => !selected.has(id));
  const index = next.indexOf(targetId) + (position === "after" ? 1 : 0);
  // An edge in another assembly is one atomic move, never a move followed
  // by a second reorder that might conflict with an intervening edit.
  if (moving.some((row) => (row.parent_id || null) !== parentId)) {
    const beforeId = next[index] ?? null;
    const ids = batch ? sourceId : [sourceId];
    placementMovePlan(tree, ids, parentId, beforeId);
    return {
      path: "/occurrences/move",
      method: "POST",
      data: { ids, parentId, beforeId },
    };
  }
  next.splice(index, 0, ...selected);
  return ids.every((id, index) => next[index] === id)
    ? null
    : {
        path: "/occurrences/" + moving[0].id + "/reorder",
        method: "POST",
        data: { ids: next },
      };
}
