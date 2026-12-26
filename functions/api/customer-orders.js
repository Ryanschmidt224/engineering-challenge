import { scheduleDate, rescheduleCustomer } from "./work-schedule.js";
// A customer/internal order is demand for a single stock record. The inventory
// ledger owns authorization, revision checks, deduplication and atomic writes.
import {
  units,
  scale,
  buildStockTotals,
} from "../../assets/work-order-stock.js";
import { locationKey, stockLocations } from "../../assets/stock-locations.js";
import { invoiceShipment } from "./sales-invoices.js";
import { adjust } from "./inventory-model.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
const key = (text) => text.normalize("NFKC").trim().toLowerCase();
function field(input, label, max = 120) {
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.trim().length > max ||
    /[\x00-\x1f\x7f]/.test(input)
  )
    fail("Enter a valid " + label + " up to " + max + " characters.");
  return input.trim();
}
function amount(input, unit) {
  if (
    !Number.isFinite(input) ||
    input <= 0 ||
    input > 1e9 ||
    units(input) / scale !== input
  )
    fail("Enter a positive quantity with up to four decimal places.");
  if (key(unit) === "pcs" && !Number.isInteger(input))
    fail("Enter a whole number of pieces.");
  return input;
}
function active(state, id) {
  const item = state.items.find((row) => row.id === id);
  if (!item || item.archived) fail("Choose an active stock item.", 409);
  return item;
}

function create(state, command, by, now, acceptedId) {
  const { source, stockId } = command;
  if (source !== "customer" && source !== "internal")
    fail("Choose Customer or Internal.");
  const name = field(
    command.name,
    source === "customer" ? "customer name" : "requester",
  );
  const reference = field(command.reference, "reference", 80);
  const item = active(state, stockId);
  const quantity = amount(command.quantity, item.unit);
  // A PO captured at acceptance belongs to that quote. A parallel manual
  // entry would take the same stock without its locked price or invoices.
  if (
    source === "customer" &&
    state.quotes?.some(
      (q) =>
        q.stage === "accepted" &&
        !q.customerOrderId &&
        q.id !== acceptedId &&
        key(q.customer) === key(name) &&
        key(q.reference) === key(reference),
    )
  )
    fail("Confirm this order from its accepted quote in Orders → Quotes.", 409);
  const orders = (state.customerOrders ??= []);
  let sequence = 1;
  for (const row of orders) {
    if (
      row.source === source &&
      key(row.name) === key(name) &&
      key(row.reference) === key(reference)
    )
      fail("This order was already recorded. Check the reference.", 409);
    sequence = Math.max(sequence, row.sequence + 1);
  }
  const current = buildStockTotals(state).customerDemand.get(stockId) ?? 0;
  if (current + units(quantity) > 1e13)
    fail("This exceeds the open order quantity limit.");
  const order = {
    id: crypto.randomUUID(),
    recordType: "customerOrder",
    sequence,
    source,
    name,
    reference,
    // Legacy callers did not send a date. Such orders must be dated before linking a build.
    dueDate:
      source === "customer"
        ? scheduleDate(
            command.dueDate,
            "customer due date",
            command.dueDate !== undefined,
          )
        : "",
    stockId,
    sku: item.sku || "",
    description: item.name,
    unit: item.unit,
    quantity,
    fulfilled: 0,
    cancelled: 0,
    createdAt: now,
    updatedAt: now,
    by,
    history: [],
  };
  orders.push(order);
  return order;
}
function fulfill(state, order, command, team, now) {
  const item = active(state, order.stockId);
  if (item.unit !== order.unit)
    fail("The stock unit changed. Check the order.", 409);
  const quantity = amount(command.quantity, item.unit);
  const allocated = buildStockTotals(state).allocations.get(order.id) ?? 0;
  if (units(quantity) > units(allocated))
    fail("Only stock reserved for this order can be shipped or issued.", 409);
  const location = command.location ?? item.location ?? "";
  if (
    typeof location !== "string" ||
    location.length > 180 ||
    /[\x00-\x1f\x7f]/.test(location)
  )
    fail("Choose a stock location.");
  const bin = stockLocations(item).find(
    (row) => locationKey(row.location) === locationKey(location),
  );
  if (!bin || units(bin.quantity) < units(quantity))
    fail("Not enough stock at the selected location.", 409);
  const internal = order.source === "internal";
  const reason =
    (internal ? "Internal issue" : "Customer shipment") +
    " · " +
    order.reference;
  adjust(state, { itemId: item.id, delta: -quantity, reason }, team, now, true);
  const movement = state.movements.at(-1);
  Object.assign(movement, {
    customerOrderId: order.id,
    location: bin.location,
  });
  order.fulfilled = (units(order.fulfilled) + units(quantity)) / scale;
  return {
    kind: internal ? "issue" : "ship",
    quantity,
    location: bin.location,
    movementId: movement.id,
  };
}

export function changeCustomerOrder(state, command, team, now, acceptedId) {
  const by = field(team.actorName, "operator name", 240);
  if (command.action === "recordCustomerOrder") {
    const order = create(state, command, by, now, acceptedId);
    return { customerOrderId: order.id, stockId: order.stockId };
  }
  const order = state.customerOrders?.find(
    (row) => row.id === command.customerOrderId,
  );
  if (!order) fail("Order unavailable. Refresh and try again.", 409);
  const open =
    units(order.quantity) - units(order.fulfilled) - units(order.cancelled);
  if (open <= 0) fail("This order is already closed.", 409);
  let event;
  if (command.action === "editCustomerOrder") {
    event = rescheduleCustomer(state, order, command.dueDate, now);
  } else if (command.action === "cancelCustomerOrder") {
    order.cancelled = open / scale;
    order.cancelledAt = now;
    event = { kind: "cancel", quantity: order.cancelled };
  } else if (command.action === "fulfillCustomerOrder") {
    event = fulfill(state, order, command, team, now);
    if (units(order.quantity) === units(order.fulfilled))
      order.completedAt = now;
  } else fail("Unknown customer order action.");
  const entry = { ...event, by, at: now };
  const receipt = { customerOrderId: order.id, stockId: order.stockId };
  if (order.quoteId && event.kind === "ship") {
    receipt.invoiceId = invoiceShipment(state, order, entry, now);
    receipt.quoteId = order.quoteId;
  }
  order.history.push(entry);
  order.updatedAt = now;
  return receipt;
}
