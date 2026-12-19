const endpoint = "/api/inventory";
const unitKey = (unit) =>
  String(unit ?? "pcs")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
export const stockProduct = (row, aliases) =>
  row.productId || aliases?.[row.projectId + "/" + row.itemId];

export function sameStockSource(row, ref, aliases) {
  const key = stockProduct(ref, aliases);
  return key
    ? stockProduct(row, aliases) === key
    : !!ref.projectId &&
        !!ref.itemId &&
        !row.productId &&
        row.projectId === ref.projectId &&
        row.itemId === ref.itemId;
}

// Commands always target a single ledger row. Keep an exact prior match
// ahead of any alias so existing work orders still post to the same stock.
export function matchStock(state, source, includeArchived = false) {
  const { items, stockAliases } = Array.isArray(state)
    ? { items: state }
    : state;
  const unit = unitKey(source.unit);
  let fallback;
  for (const item of items) {
    if ((!includeArchived && item.archived) || unitKey(item.unit) !== unit)
      continue;
    if (!sameStockSource(item, source, stockAliases)) continue;
    if (!item.archived && sameStockSource(item, source)) return item;
    if (!fallback || fallback.archived) fallback = item;
  }
  return fallback;
}

// Workshop links omit a unit. An existing pin might be tracked in metres
// or another unit. Explicit BOM and production references stay unit-specific.
export function stockForLink(state, source, params) {
  const exact = matchStock(state, source, true);
  if (
    exact ||
    !params.has("product") ||
    params.has("unit") ||
    !state.stockAliases ||
    !Object.values(state.stockAliases).includes(params.get("product"))
  )
    return exact;
  return state.items.find(
    (item) =>
      !item.archived && sameStockSource(item, source, state.stockAliases),
  );
}

// Distinct balances can predate Workshop membership. Sum each active row
// once for display, without turning the combined amount into a writable item.
export function stockForDisplay(state, source) {
  if (!state.stockAliases) return matchStock(state, source);
  const unit = unitKey(source.unit);
  let onHand = 0,
    onOrder = 0;
  const items = state.items.filter(
    (item) =>
      !item.archived &&
      unitKey(item.unit) === unit &&
      sameStockSource(item, source, state.stockAliases),
  );
  if (items.length < 2) return items[0];
  for (const item of items) {
    onHand += Math.round(item.onHand * 10000);
    onOrder += Math.round((item.onOrder || 0) * 10000);
  }
  return { onHand: onHand / 10000, onOrder: onOrder / 10000, items };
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
