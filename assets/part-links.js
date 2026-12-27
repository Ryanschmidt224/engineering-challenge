// A placement deliberately opens the build, including its local quantity,
// status and pinned revision. A part opens the shared definition instead.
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
    if (
      [
        "q",
        "type",
        "usage",
        "sort",
        "dir",
        "owner",
        "mfg",
        "stock",
        "rev",
        "scope",
        "category",
        "collection",
      ].includes(key)
    )
      result.set(key, value);
  }
  return result.toString();
}

export function partHref(row, { details = false, directory } = {}) {
  const view = new URLSearchParams();
  if (row.partId) view.set("partId", row.partId);
  view.set("from", "parts");
  if (details) view.set("show", "details");
  const returnTo = filters(directory);
  if (returnTo) view.set("list", returnTo);
  return (row.partId ? "/project.html?" : placementHref(row) + "&") + view;
}

// The numbered assembly already specifies every option. Open the same part
// from Parts and after the user adds its first finished-stock record.
export function assemblyQuoteHref({ projectId, itemId }) {
  const params = new URLSearchParams({
    quote: "new",
    assembly: projectId + "/" + itemId,
  });
  return "/inventory.html?" + params + "#quotes";
}

// A work order is an independent record, identified by its own ID. Only
// the part number goes to the reusable definition.
export function workOrderHref(id, operationId, materialId, returnTo) {
  const query = new URLSearchParams({ job: id, run: "1" });
  if (operationId) query.set("operation", operationId);
  if (materialId != null) query.set("materials", materialId);
  if (returnTo) query.set("returnTo", returnTo);
  return "/inventory.html?" + query + "#manufacturing";
}

// Keep a Parts filter or an explicit person when returning from the queue.
// A stale operation, editor trigger or earlier job must never be carried over.
export function queueOrderHref(id, materialId) {
  const url = new URL(workOrderHref(id, null, materialId), location.origin);
  const scope = new URLSearchParams(location.search);
  for (const key of ["partId", "person"]) {
    if (scope.get(key)) url.searchParams.set(key, scope.get(key));
  }
  return url.pathname + url.search + url.hash;
}

// A task or purchase line reopens the exact released job. Even a job for a
// shared part may have been started against a specific project placement.
export function manufacturingHref(row) {
  if (row.workOrderId && !row.batchId)
    return workOrderHref(row.workOrderId, row.opId);
  const href = row.fromParts ? partHref(row) : placementHref(row);
  const query = new URLSearchParams();
  if (row.batchId) query.set("batch", row.batchId);
  else if (row.opId) query.set("operation", row.opId);
  return href + (query.size ? "&" + query : "");
}

// Upgrade old direct links and pinned stock links without redirecting a
// project placement. Never resolve an item by its display number or name.
export function standaloneSource(state, itemId, url) {
  const params = url.searchParams;
  const pin = state.libraryLinks?.find((link) => link.item_id === itemId);
  const source = state.libraryItems?.find(
    (row) =>
      row.projectId === (pin?.source_project_id || state.project.id) &&
      row.itemId === (pin?.source_item_id || itemId),
  );
  if (
    (pin && !source) ||
    (params.has("partId") && (pin || source?.partId !== params.get("partId")))
  )
    throw Error("This part has moved or is unavailable. Reopen it from Parts.");
  if (pin && source) {
    location.replace(
      partHref(source, {
        details: params.get("show") === "details",
        directory: params.get("list") || "",
      }),
    );
    return null;
  }
  if (source?.partId) {
    const canonical = new URL(partHref(source), url);
    for (const [key, value] of params)
      if (!["project", "item", "occurrence", "partId", "from"].includes(key))
        canonical.searchParams.append(key, value);
    canonical.hash = url.hash;
    if (canonical.href !== url.href)
      history.replaceState(history.state, "", canonical);
  }
  return source;
}

export function directoryHref(params) {
  const query = filters(params.get("list") || "");
  return "/items.html" + (query ? "?" + query : "");
}
