import { passedCount, passedTests } from "./integration-trace.js";
import { buildStockTotals, units, scale } from "./work-order-stock.js";
import { shipmentChoices } from "./shipment-trace.js";

// One requirement always points to an earlier equipment line on this
// quote. Partial deliveries count toward readiness, cancellations do not.
export function serviceWait(state, service, allocations) {
  if (!service.requiresLine) return "";
  const label = "line " + service.requiresLine;
  const order = state.customerOrders.find(
    (o) =>
      o.id === service.requiresOrderId &&
      o.quoteId === service.quoteId &&
      o.quoteLineNo === service.requiresLine &&
      !o.serviceOnly,
  );
  if (!order || order.cancelled)
    return (
      "Review " +
      label +
      " with the customer before delivering this service. The equipment order is missing or cancelled."
    );
  const open = units(order.quantity) - units(order.fulfilled);
  if (!open) return "";
  const reserved =
    (allocations || buildStockTotals(state).allocations).get(order.id) || 0;
  if (units(reserved) < open)
    return "Waiting for all equipment on " + label + " to be ready.";
  if (
    order.configuration?.kind === "Assembly" &&
    units(passedCount(state, order)) < open
  )
    return "Waiting for integration and test on " + label + ".";
  // A spare that is ready cannot stand in for a tested unit on hold.
  const tested = order.integration
    ? passedTests(order).flatMap((test) => test.testedPicks)
    : [];
  const incomplete = shipmentChoices(state, order, open / scale).some(
    (line) => {
      if (
        line.sources.reduce((n, s) => n + units(s.max), 0) <
        units(line.required)
      )
        return true;
      return tested.some(
        (pick) =>
          pick.stockId === line.stockId &&
          !line.sources.some(
            (source) =>
              source.sourceWorkOrderId === pick.sourceWorkOrderId &&
              pick.serials.every((s) => source.serials.includes(s)),
          ),
      );
    },
  );
  return incomplete
    ? "Resolve the stock or inspection hold on " + label + "."
    : "";
}
