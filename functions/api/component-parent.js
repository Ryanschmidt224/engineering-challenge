import { addEvent, statement } from "./project-state.js";
import { projectTree } from "../../assets/project-tree-model.js";

// Let the proposed tree validate the new relationship before persisting it.
// Promotion and the first child share the command's revision gate and batch.
// A failed add must never leave an empty assembly or renumber its original.
export async function prepareComponentParent(db, tree, project, data) {
  if (!data.parentId || data.autoAssembly !== true) return;
  const parent = tree.placements.get(data.parentId);
  if (!parent || !tree.active(parent))
    throw Error("Choose an active parent part.");
  const item = tree.definitions.get(parent.item_id);
  const restrictions = await statement(
    db,
    `SELECT
    EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?) AS linked,
    EXISTS(SELECT 1 FROM engine_selections WHERE project_id=? AND id=?) AS selected`,
    project.id,
    item.id,
    project.id,
    item.id,
  ).first();
  if (restrictions.linked)
    throw Error("Open the original part in Parts to edit its component list.");
  if (item.is_assembly) return;
  if (
    item.kind !== "part" ||
    item.is_tool ||
    item.fields?.variant ||
    restrictions.selected
  )
    throw Error(
      "Choose an original physical part. Tools, variants and imported catalog selections can be components but cannot own this assembly.",
    );
  tree.definitions.set(item.id, { ...item, is_assembly: true });
  // In particular, reject turning a repeated part into its own ancestor.
  projectTree([...tree.definitions.values()], [...tree.placements.values()]);
  return (w) => {
    w.update(
      "engine_items",
      { is_assembly: 1 },
      { project_id: project.id, id: item.id, is_assembly: 0 },
    );
    // Record this once, with the first component. Unlike a field on the
    // engineering definition this survives restores without changing the
    // design fingerprint or the contents of an earlier released revision.
    addEvent(
      w,
      project.id,
      item.id,
      "component_parent",
      "First component added",
      {
        occurrence_id: parent.id,
        source: { id: item.id, name: item.name, part_number: item.part_number },
      },
      "Part becomes an assembly while it has active components.",
    );
  };
}
