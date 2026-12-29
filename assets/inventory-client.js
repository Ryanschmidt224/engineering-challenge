import { combinedStock } from "./work-order-stock.js";
const endpoint = "/api/inventory";
const unitKey = (unit) =>
  String(unit ?? "pcs")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
export const stockProduct = (row, aliases) =>
  row.productId || aliases?.[row.projectId + "/" + row.itemId];

const partKey = (row, parts) =>
  row.partId || parts?.[row.projectId + "/" + row.itemId];

// A selected Workshop product takes precedence over a company part. A pin
// may still point to a different catalog product from the current design.
export function sameStockSource(row, ref, aliases, parts) {
  const key = stockProduct(ref, aliases);
  const product = stockProduct(row, aliases);
  if (key || product) return key === product;
  const id = partKey(ref, parts);
  if (id && partKey(row, parts)) return id === partKey(row, parts);
  return exactStockSource(row, ref);
}

export function exactStockSource(row, ref) {
  if (row.productId || ref.productId) return row.productId === ref.productId;
  return (
    !!ref.projectId &&
    !!ref.itemId &&
    row.projectId === ref.projectId &&
    row.itemId === ref.itemId
  );
}

// Commands always target a single ledger row. Keep an exact prior match
// ahead of any alias so existing work orders still post to the same stock.
export function matchStock(
  state,
  source,
  includeArchived = false,
  stockId = "",
) {
  const { items, stockAliases, partAliases } = Array.isArray(state)
    ? { items: state }
    : state;
  const unit = unitKey(source.unit);
  let fallback;
  for (const item of items) {
    if ((!includeArchived && item.archived) || unitKey(item.unit) !== unit)
      continue;
    if (stockId && item.id !== stockId) continue;
    if (!sameStockSource(item, source, stockAliases, partAliases)) continue;
    if (!item.archived && exactStockSource(item, source)) return item;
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
      !item.archived &&
      sameStockSource(item, source, state.stockAliases, state.partAliases),
  );
}

// Distinct balances can predate Workshop membership. Sum each active row
// once for display, without turning the combined amount into a writable item.
export function stockForDisplay(state, source) {
  if (!state.stockAliases && !state.partAliases && !source.partId)
    return matchStock(state, source);
  const unit = unitKey(source.unit);
  const items = state.items.filter(
    (item) =>
      !item.archived &&
      unitKey(item.unit) === unit &&
      sameStockSource(item, source, state.stockAliases, state.partAliases),
  );
  if (items.length < 2) return items[0];
  return combinedStock(items);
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
        scheduleWarning: data?.scheduleWarning === true,
        uncertain: !!body && (response.status >= 500 || response.ok),
      },
    );
  return data;
}
export function getWorkflow(
  projectId,
  historyId = new URLSearchParams(location.search).get("job"),
) {
  const query = new URLSearchParams({ view: "workflow" });
  if (projectId) query.set("project", projectId);
  if (historyId) query.set("history", historyId);
  return request("?" + query);
}
export function getInventory({
  includeSource = true,
  planning = false,
  directory = false,
} = {}) {
  if (directory) return request("?view=stock&directory=1");
  if (planning) return request("?view=planning");
  const url = new URL(location.href),
    query = new URLSearchParams();
  if (/^\/inventory(?:\.html|\/)?$/.test(url.pathname)) {
    if (!includeSource) return request("");
    for (const key of ["project", "item", "partId", "product", "unit"])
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
    const check =
      command.action === "releaseWorkOrder" ||
      command.action === "editCustomerOrder" ||
      (command.action === "editWorkOrder" && command.schedule);
    let data;
    try {
      data = await request(
        "",
        check ? { ...body, reviewSchedule: true } : body,
      );
    } catch (error) {
      if (!check || !error.scheduleWarning) throw error;
      const proceed = await window.BSConfirmation.open({
        title: "This change takes material from another order",
        message: error.message,
        confirmLabel: "Apply schedule change",
      });
      if (!proceed)
        throw Object.assign(Error("Schedule unchanged."), { status: 400 });
      // Keep the original inventory revision. A concurrent allocation
      // requires a new review, even after this warning was accepted.
      data = await request("", body);
    }
    pending.delete(key);
    return data;
  } catch (error) {
    if (error.status >= 400 && error.status < 500) pending.delete(key);
    throw error;
  }
}
