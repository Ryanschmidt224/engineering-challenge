// The regular parts index includes archived sources and other placements of
// this parent. A new component must not reuse itself or an ancestor.
import { organizationKey } from "./part-organization.js";

export function availableComponents(
  state,
  parentId,
  { assembly = false, physical = true } = {},
) {
  const blocked = new Set();
  const rows = new Map(state.occurrences.map((row) => [row.id, row]));
  for (
    let parent = rows.get(parentId);
    parent && !blocked.has(parent.item_id);
    parent = rows.get(parent.parent_id)
  ) {
    blocked.add(parent.item_id);
  }
  const identities = new Set();
  for (const id of blocked) {
    const link = state.libraryLinks?.find((row) => row.item_id === id);
    identities.add(
      link
        ? link.source_project_id + "/" + link.source_item_id
        : state.project.id + "/" + id,
    );
  }
  return (state.libraryItems || []).filter(
    (item) =>
      !item.archived &&
      !item.detached &&
      item.occurrenceId &&
      (!assembly || (item.effectiveAssembly ?? item.is_assembly)) &&
      (!physical || item.kind === "part") &&
      !identities.has(item.projectId + "/" + item.itemId),
  );
}

export function inComponentScope(items, scope, organization, id) {
  if (scope === "all") return items;
  const keys = new Set(
    scope === "stock"
      ? organization?.commonStock
      : organization?.collections.find((group) => group.id === id)?.partIds,
  );
  return items.filter((item) => keys.has(organizationKey(item)));
}
