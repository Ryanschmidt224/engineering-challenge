import { projectTree } from "./project-tree-model.js";
import { treeDropPlan } from "./project-tree-drag.js";

// A library workspace contains many unrelated parts. Every edit is relative
// to one occurrence of the part being viewed, even when numbers repeat.
export function componentScope(state, rootId) {
  const tree = projectTree(state.items, state.occurrences);
  const pins = new Map(
    (state.libraryLinks || []).map((pin) => [pin.item_id, pin]),
  );
  const root = tree.placements.get(rootId);
  if (!root || !tree.active(root)) throw Error("Open an active part.");
  const entries = new Map();
  const active = Array.from(tree.placements.values()).filter(tree.active);
  function visit(row, parent) {
    const item = tree.definitions.get(row.item_id);
    if (item.kind !== "part" || item.is_tool) return;
    const pin = pins.get(item.id);
    const source = state.libraryItems?.find(
      (r) =>
        r.projectId === (pin?.source_project_id || state.project.id) &&
        r.itemId === (pin?.source_item_id || item.id),
    );
    // A pin can move in its owning assembly. Its internal composition stays
    // at the revision captured by that assembly until explicitly updated.
    const editable = !!parent?.accepts;
    const accepts =
      !!item.is_assembly &&
      !item.fields?.assemblyBuild &&
      !pin &&
      (parent ? editable : !state.project.archived_at);
    const entry = {
      row,
      item,
      parent,
      pin,
      source,
      editable,
      accepts,
      children: [],
    };
    entries.set(row.id, entry);
    parent?.children.push(entry);
    for (const child of tree.children.get(row.id) || [])
      if (tree.active(child)) visit(child, entry);
  }
  visit(root, null);
  function requireMove(id, parentId) {
    const source = entries.get(id),
      target = entries.get(parentId);
    if (!source?.editable || !target?.accepts)
      throw Error("Choose a component and an editable assembly in this tree.");
    if (
      tree
        .path(target.row)
        .some((p) => p.id === id || p.item_id === source.item.id)
    )
      throw Error("An assembly cannot contain itself.");
  }
  function drop(id, targetId, position) {
    if (id === targetId) return null;
    const target = entries.get(targetId);
    requireMove(id, position === "inside" ? targetId : target?.parent?.row.id);
    return treeDropPlan(tree, id, targetId, position);
  }
  function removal(id) {
    const entry = entries.get(id);
    if (!entry?.editable) throw Error("Choose a component you can edit.");
    // Archive applies to a whole branch. Check all records, including
    // attached documents and tools omitted from the physical BOM.
    const branch = active.filter((row) =>
      tree.path(row).some((parent) => parent.id === id),
    );
    const members = new Set(branch.map((row) => row.id));
    const elsewhere = new Set(
      active.filter((row) => !members.has(row.id)).map((row) => row.item_id),
    );
    const sole = branch.some(
      (row) => !pins.has(row.item_id) && !elsewhere.has(row.item_id),
    );
    if (sole && !state.librarySpace)
      throw Error(
        "This branch contains the only original placement. Keep it here or move it to another assembly.",
      );
    return { detach: sole, members };
  }
  return { tree, entries, drop, requireMove, removal };
}
