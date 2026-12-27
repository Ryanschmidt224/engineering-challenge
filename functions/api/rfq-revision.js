import { statement, uuid } from "./project-state.js";
import { changeOrder } from "./route-orders.js";
import { reject } from "./vendor-store.js";

// Reopening the price of a placed PO is an explicit cancellation, never
// an edit of an approved line. Keep the first PO and all of its releases
// discoverable by number throughout any subsequent revisions.
export function cancelForRevision(state, q, command, team, now) {
  if (
    !uuid(command.cancelOrderId) ||
    command.cancelOrderId !== q.orderId ||
    q.stage !== "ordered"
  )
    reject(409, "Confirm cancellation of the current purchase order.");
  const order = state.orders.find((o) => o.id === q.orderId);
  if (!order || order.rfqId !== q.id || order.rfqOfferId !== q.selectedId)
    reject(409, "The linked purchase order has changed.");
  if (
    !["draft", "ordered"].includes(order.status) ||
    order.receipts?.length ||
    order.lines.some(
      (line) => line.pendingInspection || line.received || line.rejected,
    )
  )
    reject(
      409,
      "A delivery or inspection is already recorded. Resolve the existing purchase order.",
    );
  changeOrder(state, { action: "cancel", orderId: order.id }, team, now);
  order.rfqRevisionCancelled = true;
  q.replacesOrderId = order.id;
  q.reorderVendorId = order.vendorId;
  q.cancelledSelectionId = q.selectedId;
  delete q.orderId;
  q.stage = "hold";
  q.selectedId = "";
  return order;
}

export function verifyReplacement(q, selected, vendors) {
  if (!q.replacesOrderId) return;
  if (vendors.length !== 1 || vendors[0].id !== q.reorderVendorId)
    reject(409, "Invite only the supplier from the cancelled purchase order.");
  if (
    ["scope", "stockId", "projectId", "itemId", "opId", "workOrderId"].some(
      (key) => q[key] !== selected[key],
    )
  )
    reject(
      409,
      "Keep the same item and operation when replacing this purchase order.",
    );
}

// Shipments advance a separate portal revision. An inventory revision alone
// cannot detect a supplier reporting a shipment while the buyer cancels.
// Check again inside the same SQL gate that admits the cancellation.
export async function guardShipment(db, ownerId, orderId, sync) {
  const table =
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='vendor_portals'";
  if (!(await db.prepare(table).first())) {
    sync.guard += " AND NOT EXISTS(" + table + ")";
    return;
  }
  const shipped =
    "SELECT 1 FROM vendor_portals WHERE owner_id=? AND order_id=? AND coalesce(json_array_length(payload,'$.shipments'),0)>0";
  if (await statement(db, shipped, ownerId, orderId).first())
    reject(
      409,
      "The vendor has already shipped against this order. Resolve the delivery before changing the order.",
    );
  sync.guard += " AND NOT EXISTS(" + shipped + ")";
  sync.values.push(ownerId, orderId);
}
