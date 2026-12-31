import { passedCount } from "./integration-trace.js";
import { serviceWait } from "./service-prerequisite.js";
import { buildStockTotals, units, scale } from "./work-order-stock.js";

// Reservation protects the components. A passed test releases only that
// many sets to shipping, including when a customer takes a partial delivery.
export function shippable(state, order, reserved) {
  return order.configuration?.kind === "Assembly"
    ? Math.min(reserved, passedCount(state, order))
    : reserved;
}

const quantityLabel = (n, unit) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 4 }) +
  " " +
  (n === 1 && (!unit || unit === "pcs") ? "pc" : unit || "pcs");

// Keep the department desk, customer register and shipping queue in agreement.
// Only a fully covered line is ready. A partial pick stays available for review.
export function shippingReadiness(state, order, allocations) {
  const quantity =
    (units(order.quantity) - units(order.fulfilled) - units(order.cancelled)) /
    scale;
  const reserved = allocations.get(order.id) || 0;
  const passed = shippable(state, order, reserved);
  const testing = passed < reserved && quantity > 0;
  const hold =
    quantity <= 0
      ? ""
      : order.serviceOnly
        ? serviceWait(state, order, allocations)
        : testing
          ? "Testing required"
          : passed < quantity
            ? quantityLabel(
                (units(quantity) - units(passed)) / scale,
                order.unit,
              ) + " short"
            : "";
  return {
    quantity,
    available: order.serviceOnly ? (hold ? 0 : quantity) : passed,
    ready: quantity > 0 && !hold,
    testing,
    status:
      quantity <= 0
        ? order.serviceOnly
          ? "Delivered"
          : "Shipped"
        : hold || quantityLabel(quantity, order.unit) + " ready",
  };
}

export function shippingHref(orderId, orderTab, tab, invoiceId, stage) {
  const query = new URLSearchParams({ customerOrder: orderId, orderTab });
  if (invoiceId) query.set("invoice", invoiceId);
  if (stage) query.set("stage", stage);
  return "/inventory.html?" + query + "#" + tab;
}

// The same order can have multiple deliveries and unpaid invoices. All
// entry points must identify the exact invoice being reviewed.
export function invoiceHref(invoice) {
  return shippingHref(
    invoice.customerOrderId,
    "invoices",
    invoice.stage === "issued" ? "payments" : "invoices",
    invoice.id,
  );
}

export function shippingQueues(state) {
  const queues = {
    ready: [],
    waiting: [],
    shipments: [],
    draft: [],
    issued: [],
    paid: [],
  };
  const { allocations } = buildStockTotals(state);
  const customers = (state.customerOrders || []).filter(
    (o) => o.source === "customer",
  );
  const byId = new Map(customers.map((order) => [order.id, order]));
  const bills = new Map();
  const labels = { draft: "Draft", issued: "Issued", paid: "Paid" };
  for (const invoice of state.invoices || []) {
    const order = byId.get(invoice.customerOrderId);
    if (!order || !Object.hasOwn(labels, invoice.stage)) continue;
    bills.set(invoice.id, invoice);
    queues[invoice.stage].push({
      order,
      invoice,
      status: labels[invoice.stage],
      href: invoiceHref(invoice),
    });
  }
  for (const key of Object.keys(labels))
    queues[key].sort((a, b) =>
      (b.invoice.createdAt || "").localeCompare(a.invoice.createdAt || ""),
    );
  customers.sort(
    (a, b) =>
      (a.dueDate || "9999").localeCompare(b.dueDate || "9999") ||
      a.sequence - b.sequence,
  );
  for (const order of customers) {
    const readiness = shippingReadiness(state, order, allocations);
    if (readiness.quantity > 0) {
      queues[readiness.ready ? "ready" : "waiting"].push({
        order,
        ...readiness,
        href: shippingHref(
          order.id,
          "shipping",
          "ready-to-ship",
          null,
          readiness.ready ? "" : "waiting",
        ),
      });
    }
    // Each shipment is a separate event. A partial shipment can have its own
    // invoice and payment while the order is still in the pick queue.
    for (const event of order.history || []) {
      if (event.kind !== "ship" && event.kind !== "deliver") continue;
      queues.shipments.push({
        order,
        event,
        invoice: bills.get(event.invoiceId),
        status: event.kind === "ship" ? "Shipped" : "Delivered",
        href: shippingHref(order.id, "history", "shipments"),
      });
    }
  }
  queues.shipments.sort((a, b) => b.event.at.localeCompare(a.event.at));
  return queues;
}
