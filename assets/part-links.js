// Until definitions move out of project storage, their lookup key is the
// original project AND item. A placement link deliberately keeps its context.
export function placementHref({ projectId, itemId, occurrenceId }) {
  const params = new URLSearchParams({ project: projectId, item: itemId });
  if (occurrenceId) params.set("occurrence", occurrenceId);
  return "/project.html?" + params;
}

// Preserve directory filters only. Never replay an editor action or accept a
// redirect URL from the query string.
function filters(search) {
  const result = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(search)) {
    if (["q", "type", "usage", "sort", "dir"].includes(key))
      result.set(key, value);
  }
  return result.toString();
}

export function partHref(row, { details = false, directory } = {}) {
  const view = new URLSearchParams({ from: "parts" });
  if (details) view.set("show", "details");
  const returnTo = filters(directory);
  if (returnTo) view.set("list", returnTo);
  return placementHref(row) + "&" + view;
}

export function directoryHref(params) {
  const query = filters(params.get("list") || "");
  return "/items.html" + (query ? "?" + query : "");
}
