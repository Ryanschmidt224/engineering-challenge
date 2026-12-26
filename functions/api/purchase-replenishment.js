// Count open orders and draft proposals separately. Only placed orders belong
// in the inventory projection. A draft covers a proposal, not a delivery.
import {
  buildStockTotals,
  stockPosition,
  purchaseQuantity,
} from "../../assets/work-order-stock.js";
import { applyInventory } from "./inventory-model.js";
import { resolveProductionStock } from "./inventory-source.js";

export function projectedBefore(state) {
  const configured = state.items.filter(
    (item) => !item.archived && (item.purchaseQty || item.reorderQty),
  );
  if (!configured.length) return new Map();
  const totals = buildStockTotals(state);
  return new Map(
    configured.map((item) => [
      item.id,
      stockPosition(state, item, totals).projected,
    ]),
  );
}

function quantity(item, projected, totals) {
  return purchaseQuantity(
    item,
    projected,
    (totals.drafts.get(item.id) || 0) / 10000,
  );
}

function reason(item, team, amount) {
  if (item.projectId && !item.purchased)
    return "Review the part’s supply method.";
  if (!team.vendors.some((v) => v.id === item.vendorId && !v.archived))
    return "Choose an active preferred vendor.";
  if (!team.people.some((p) => p.id === item.buyerId && !p.archived))
    return "Choose an active purchasing owner.";
  if (
    amount > 1e9 ||
    !Number.isSafeInteger(Math.round((item.unitCents || 0) * amount))
  )
    return "Split this quantity into smaller purchases.";
  return "";
}

// Read-only and always based on the latest stock, even after a user cancels
// a proposal. Never turn a refresh into a write.
export function purchaseNeeds(items, totals, team) {
  const pending = [];
  for (const item of items) {
    if (!item.purchaseQty || item.archived) continue;
    const amount = quantity(item, item.projected, totals);
    if (amount)
      pending.push({
        stockId: item.id,
        quantity: amount,
        reason:
          reason(item, team, amount) ||
          "Review the shortage before reordering.",
      });
  }
  return pending;
}

export async function draftPurchases(
  db,
  identity,
  state,
  command,
  result,
  now,
  revisions,
  before,
  snapshot,
  features,
) {
  // Cancellation is a buyer decision. Only new demand or an explicit change
  // to the item's purchase settings can propose more stock.
  if (
    ["cancel", "cancelCustomerOrder", "saveOrder", "saveRouteOrder"].includes(
      command.action,
    )
  )
    return;
  const configured = state.items.filter(
    (i) => !i.archived && i.purchaseQty > 0,
  );
  if (!configured.length) return;
  const totals = buildStockTotals(state);
  const targets = [];
  for (const item of configured) {
    const projected = stockPosition(state, item, totals).projected;
    const editing = command.action === "saveItem" && result.itemId === item.id;
    const old =
      editing && JSON.parse(snapshot.get("items" + item.id) || "null");
    const affected =
      (editing &&
        (!old ||
          [
            "purchaseQty",
            "buyerId",
            "vendorId",
            "minStock",
            "targetStock",
            "minOrderQty",
            "orderMultiple",
          ].some((key) => (old[key] || 0) !== (item[key] || 0)))) ||
      ((command.action === "recordCustomerOrder" ||
        command.action === "convertQuote") &&
        (result.stockIds ?? [result.stockId]).includes(item.id)) ||
      before.get(item.id) > projected;
    if (!affected) continue;
    const amount = quantity(item, projected, totals);
    if (amount)
      targets.push({
        ...item,
        amount,
        ...(features?.team === false && {
          buyerId: identity.directory.ownerPersonId,
        }),
      });
  }
  if (!targets.length) return;
  // A former buy part may now be made in-house. Recheck linked supply types
  // on fresh copies so a current project lookup never alters the stock ledger.
  await resolveProductionStock(
    db,
    identity.ownerId,
    { items: targets },
    undefined,
    revisions,
  );
  for (const item of targets) {
    const team = identity.directory;
    if (reason(item, team, item.amount)) continue;
    const order = {
      buyerId: item.buyerId,
      vendorId: item.vendorId,
      lines: [
        { stockId: item.id, quantity: item.amount, unitCents: item.unitCents },
      ],
      notes:
        "Draft created at the reorder point. Review quantity and pricing before placing.",
    };
    const { orderId } = applyInventory(
      state,
      { action: "saveOrder", order },
      team,
      now,
    );
    (result.draftOrderIds ??= []).push(orderId);
  }
}
