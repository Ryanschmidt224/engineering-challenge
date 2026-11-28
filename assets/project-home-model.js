import { projectTree } from "./project-tree-model.js";
import { normalizeOverview } from "./project-overview-model.js?v=cad-details-20261128";
export const homeViews = ["details", "overview", "status"];
export const homeViewKey = "bs-project-home-view";
export function homePreference(storage = () => localStorage) {
  let memory = "overview";
  return {
    read(url) {
      const explicit = url?.searchParams.get("home");
      if (homeViews.includes(explicit)) return explicit;
      try {
        const saved = storage().getItem(homeViewKey);
        if (homeViews.includes(saved)) memory = saved;
      } catch {
        /* Private/restricted storage still works in this tab. */
      }
      return memory;
    },
    write(value) {
      if (!homeViews.includes(value)) return;
      memory = value;
      try {
        storage().setItem(homeViewKey, value);
      } catch {
        /* Retain this selection in memory. */
      }
    },
  };
}
export function projectHomeData(state) {
  const tree = projectTree(state.items, state.occurrences);
  const tasks = state.occurrences.filter(tree.active).map((placement) => ({
    placement,
    item: tree.definitions.get(placement.item_id),
    path: tree
      .path(placement)
      .map((row) => row.name)
      .join(" / "),
  }));
  return {
    overview: normalizeOverview(state.project.overview || {}),
    tasks,
    complete: tasks.filter((row) => row.placement.build_status === "complete")
      .length,
    notStarted: tasks.filter(
      (row) => row.placement.build_status === "not_started",
    ).length,
    attention: tasks.filter((row) => !!row.placement.attention).length,
  };
}
export function matchesTask(row, filter) {
  return (
    filter === "all" ||
    (filter === "attention"
      ? !!row.placement.attention
      : row.placement.build_status === filter)
  );
}
