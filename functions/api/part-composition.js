import { projectTree } from "../../assets/project-tree-model.js";

// A detached assembly retains the composition it had at removal. Project
// lists and rollups keep using the unchanged physical rows. Reconstruct
// only the selected archive group, excluding earlier, separately removed
// children, for engineering snapshots.
export function engineeringTree(items, placements, context) {
  if (!context.id) {
    // An unplaced assembly has no children. Do not let its null ID
    // collect the project roots or become its own parent.
    const empty = projectTree(items, []);
    return { ...empty, subtree: () => [context] };
  }
  if (!context.removed_at || !context.archive_group_id)
    return projectTree(items, placements);
  return projectTree(
    items,
    placements.map((row) =>
      row.archive_group_id === context.archive_group_id
        ? {
            ...row,
            removed_at: null,
            parent_id: row.id === context.id ? null : row.parent_id,
          }
        : row,
    ),
  );
}
