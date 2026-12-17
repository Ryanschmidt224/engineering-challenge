const endpoint = "/api/inventory";
const unitKey = (unit) =>
  String(unit ?? "pcs")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
export function matchStock(
  items,
  { productId, projectId, itemId, unit },
  includeArchived = false,
) {
  return items.find(
    (item) =>
      (includeArchived || !item.archived) &&
      unitKey(item.unit) === unitKey(unit) &&
      (productId
        ? item.productId === productId
        : !!projectId &&
          !!itemId &&
          !item.productId &&
          item.projectId === projectId &&
          item.itemId === itemId),
  );
}
async function request(query, body) {
  const response = await fetch(endpoint + query, {
    credentials: "same-origin",
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  }).catch(() => {
    throw Object.assign(
      Error(
        body
          ? "Save unconfirmed. Retry the same change or refresh to check the latest counts."
          : "Inventory could not load. Check the connection and refresh.",
      ),
      { uncertain: !!body },
    );
  });
  const data = await response.json().catch(() => null);
  if (
    !response.ok ||
    !data?.revision ||
    !Array.isArray(data?.items) ||
    !Array.isArray(data?.orders)
  )
    throw Object.assign(
      Error(
        data?.error ||
          "Could not confirm the inventory request. Refresh and check before making another change.",
      ),
      {
        status: response.status,
        uncertain: !!body && (response.status >= 500 || response.ok),
      },
    );
  return data;
}
export function getWorkflow(projectId) {
  const query = new URLSearchParams({ view: "workflow" });
  if (projectId) query.set("project", projectId);
  return request("?" + query);
}
export function getInventory({ includeSource = true } = {}) {
  const url = new URL(location.href),
    query = new URLSearchParams();
  if (/^\/inventory(?:\.html|\/)?$/.test(url.pathname)) {
    if (!includeSource) return request("");
    for (const key of ["project", "item", "product", "unit"])
      if (url.searchParams.get(key)) query.set(key, url.searchParams.get(key));
  } else query.set("view", "stock");
  return request(query.size ? "?" + query : "");
}
// If the response to an accepted change is lost, a retry with the same
// revision and inputs must carry the original receipt ID.
const pending = new Map();
export async function changeInventory(state, command) {
  const key = JSON.stringify([state.revision, command]);
  if (!pending.has(key)) pending.set(key, crypto.randomUUID());
  const body = {
    ...command,
    expectedRevision: state.revision,
    operationId: pending.get(key),
  };
  try {
    const data = await request("", body);
    pending.delete(key);
    return data;
  } catch (error) {
    if (error.status >= 400 && error.status < 500) pending.delete(key);
    throw error;
  }
}
