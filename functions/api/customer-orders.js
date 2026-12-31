import { serviceWait } from "../../assets/service-prerequisite.js";
import { shipmentTrace } from "./shipment-trace.js";
import { passedCount } from "../../assets/integration-trace.js";
import {
  reviewUnresolved,
  integrationEvidence,
  integrationShipment,
} from "./integration-trace.js";
import { lineAmount } from "../../assets/purchase-cost.js";
import { scheduleDate, rescheduleCustomer } from "./work-schedule.js";
// A customer/internal order tracks one stock item, configured set or service. The inventory
// ledger owns authorization, revision checks, deduplication and atomic writes.
import {
  units,
  scale,
  buildStockTotals,
} from "../../assets/work-order-stock.js";
import {
  locationKey,
  stockLocations,
  configurationPicks,
} from "../../assets/stock-locations.js";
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

function create(state, command, by, now, acceptance, batch) {
  const { source, stockId } = command;
  if (source !== "customer" && source !== "internal")
    fail("Choose Customer or Internal.");
  const name = field(
    command.name,
    source === "customer" ? "customer name" : "requester",
  );
  const reference = field(command.reference, "reference", 80);
  // The server passes the accepted line separately. Never trust a manual
  // order's payload to bypass stock checks or duplicate PO protection.
  const { quoteId, line } = acceptance ?? {};
  const serviceOnly = line?.kind === "service" && !line.stockId;
  const configuration =
    line?.kind === "configured" && !line.stockId && line.configuration;
  const item = serviceOnly || configuration ? line : active(state, stockId);
  const quantity = amount(command.quantity, item.unit);
  // A PO captured at acceptance belongs to that quote. A parallel manual
  // entry would take the same stock without its locked price or invoices.
  if (
    source === "customer" &&
    state.quotes?.some(
      (q) =>
        q.stage === "accepted" &&
        q.id !== quoteId &&
        key(q.customer) === key(name) &&
        (q.lines ?? [q]).some(
          (row) =>
            !row.customerOrderId &&
            (!q.lines || row.approval === "accepted") &&
            key(row.reference) === key(reference),
        ),
    )
  )
    fail("Confirm this order from its accepted quote in Orders → Quotes.", 409);
  const orders = (state.customerOrders ??= []);
  let sequence = 1;
  for (const row of orders) {
    if (
      !batch?.includes(row) &&
      (!quoteId || row.quoteId !== quoteId) &&
      row.source === source &&
      key(row.name) === key(name) &&
      key(row.reference) === key(reference)
    )
      fail("This order was already recorded. Check the reference.", 409);
    sequence = Math.max(sequence, row.sequence + 1);
  }
  const demand = serviceOnly ? null : buildStockTotals(state).customerDemand;
  if (configuration) {
    // Validate every frozen component before opening the order. A later
    // catalog revision cannot substitute another SKU or change quantities.
    const seen = new Set();
    if (!Number.isInteger(quantity) || !configuration.parts.length)
      fail("Choose complete systems with at least one part.");
    for (const part of configuration.parts) {
      const stock = active(state, part.stockId);
      if (seen.has(stock.id) || stock.unit !== part.unit)
        fail(
          "Review duplicate selections and stock units before ordering.",
          409,
        );
      seen.add(stock.id);
      const required = units(amount(part.quantity, stock.unit)) * quantity;
      if (required + (demand.get(stock.id) ?? 0) > 1e13)
        fail("This exceeds the open order quantity limit.");
    }
  } else if ((demand?.get(stockId) ?? 0) + units(quantity) > 1e13)
    fail("This exceeds the open order quantity limit.");
  // The customer's PO is an external reference. Use a shop number for
  // our own order, shared by approved lines from the same quote and PO.
  const prior =
    batch?.[0] ||
    (quoteId &&
      orders.find(
        (o) => o.quoteId === quoteId && key(o.reference) === key(reference),
      ));
  const salesNumber =
    prior?.salesNumber || "SO-" + (prior?.sequence || sequence);
  const unitCents = acceptance ? line.unitCents : command.unitCents;
  if (
    unitCents != null &&
    (source !== "customer" ||
      !Number.isSafeInteger(unitCents) ||
      unitCents < 0 ||
      !Number.isSafeInteger(lineAmount({ quantity, unitCents })))
  )
    fail("Check the customer unit price.");
  const order = {
    id: crypto.randomUUID(),
    ...(source === "customer" && { salesNumber }),
    ...(unitCents != null && { unitCents }),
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
    description: line?.description || item.name,
    ...(serviceOnly && { serviceOnly }),
    ...(configuration && { configuration: structuredClone(configuration) }),
    ...(configuration?.kind === "Assembly" && {
      integration: { number: "WO-INT-" + sequence, accepted: 0 },
    }),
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
// Configured assemblies have no shared finished SKU. Keep their one-step
// work order on the sale, so sign-off applies to this exact frozen selection.
// Older open orders start with only their already-shipped quantity exempt.
function recordIntegration(state, order, command) {
  if (order.configuration?.kind !== "Assembly")
    fail("Choose a configured assembly.", 409);
  const { result } = command;
  if (!["pass", "fail"].includes(result)) fail("Choose a test result.");
  const quantity = amount(command.quantity, "pcs");
  const reserved = buildStockTotals(state).allocations.get(order.id) || 0;
  const accepted = order.fulfilled + passedCount(state, order);
  if (quantity > reserved - (accepted - order.fulfilled))
    fail("Only reserved sets still awaiting integration can be tested.", 409);
  const note = command.note ? field(command.note, "test note", 500) : "";
  const evidence = integrationEvidence(state, order, quantity, command);
  const work = (order.integration ??= {
    number: "WO-INT-" + order.sequence,
    accepted,
  });
  work.accepted = accepted + (result === "pass" ? quantity : 0);
  return {
    kind: "integration",
    number: work.number,
    quantity,
    result,
    note,
    ...evidence,
  };
}
function shipConfiguration(state, order, command, team, now) {
  const quantity = amount(command.quantity, "pcs");
  const reserved = buildStockTotals(state).allocations.get(order.id) || 0;
  if (quantity > reserved)
    fail(
      "Only complete systems with all selected components reserved can ship.",
      409,
    );
  if (
    order.configuration.kind === "Assembly" &&
    quantity > passedCount(state, order)
  )
    fail(
      "Complete integration and pass the test for each assembly before shipping.",
      409,
    );
  // Compute the whole pick list before the first deduction. In one ledger
  // transaction each pick gets a location and movement, while the customer
  // gets one shipment and one invoice at the frozen system price.
  const picks = configurationPicks(
    order.configuration,
    new Map(state.items.map((i) => [i.id, i])),
    quantity,
  );
  const trace = integrationShipment(state, order, quantity, command);
  const movementIds = [];
  for (const { part, location, quantity: picked } of picks) {
    adjust(
      state,
      {
        itemId: part.stockId,
        delta: -picked,
        reason: "Customer shipment · " + order.reference + " · " + order.sku,
      },
      team,
      now,
      true,
    );
    const movement = state.movements.at(-1);
    Object.assign(movement, { customerOrderId: order.id, location });
    movementIds.push(movement.id);
  }
  order.fulfilled += quantity;
  return { kind: "ship", quantity, movementIds, ...trace };
}

function fulfill(state, order, command, team, now, open) {
  if (order.configuration)
    return shipConfiguration(state, order, command, team, now);
  // Labor is delivered in billable units. No bin, reservation or physical
  // movement belongs in the stock ledger for those deliveries.
  if (order.serviceOnly) {
    const hold = serviceWait(state, order);
    if (hold) fail(hold, 409);
    const quantity = amount(command.quantity, order.unit);
    if (units(quantity) > open)
      fail("The quantity exceeds the undelivered balance.", 409);
    order.fulfilled = (units(order.fulfilled) + units(quantity)) / scale;
    return { kind: "deliver", quantity };
  }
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
  const trace = shipmentTrace(state, order, quantity, command);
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
    ...trace,
    quantity,
    location: bin.location,
    movementId: movement.id,
  };
}

function orderReceipt(order) {
  return {
    customerOrderId: order.id,
    stockId: order.stockId,
    ...(order.configuration && {
      stockIds: order.configuration.parts.map((p) => p.stockId),
    }),
  };
}

export function changeCustomerOrder(state, command, team, now, acceptance) {
  const by = field(team.actorName, "operator name", 240);
  if (command.action === "recordCustomerOrder") {
    // Only rows created in this command may share the manual reference.
    // The inventory store commits the full set after validation and replenishment.
    if (command.extraLines !== undefined && !acceptance) {
      if (!Array.isArray(command.extraLines) || command.extraLines.length > 99)
        fail("Use at most 100 order lines.");
      const batch = [create(state, command, by, now)];
      for (const { stockId, quantity, unitCents } of command.extraLines)
        batch.push(
          create(
            state,
            { ...command, stockId, quantity, unitCents },
            by,
            now,
            null,
            batch,
          ),
        );
      return {
        ...orderReceipt(batch[0]),
        stockIds: batch.map((o) => o.stockId),
        customerOrderIds: batch.map((o) => o.id),
      };
    }
    const order = create(state, command, by, now, acceptance);
    return orderReceipt(order);
  }
  const order = state.customerOrders?.find(
    (row) => row.id === command.customerOrderId,
  );
  if (!order) fail("Order unavailable. Refresh and try again.", 409);
  const open =
    units(order.quantity) - units(order.fulfilled) - units(order.cancelled);
  if (open <= 0) fail("This order is already closed.", 409);
  let event;
  if (command.action === "recordIntegration") {
    event = recordIntegration(state, order, command);
  } else if (command.action === "editCustomerOrder") {
    event = rescheduleCustomer(state, order, command.dueDate, now);
  } else if (command.action === "cancelCustomerOrder") {
    order.cancelled = open / scale;
    order.cancelledAt = now;
    event = { kind: "cancel", quantity: order.cancelled };
  } else if (command.action === "fulfillCustomerOrder") {
    event = fulfill(state, order, command, team, now, open);
    if (units(order.quantity) === units(order.fulfilled))
      order.completedAt = now;
  } else fail("Unknown customer order action.");
  if (order.integration && (order.cancelledAt || order.completedAt))
    reviewUnresolved(state, order, by, now);
  const entry = { ...event, by, at: now };
  const receipt = orderReceipt(order);
  if (order.quoteId && ["ship", "deliver"].includes(event.kind)) {
    receipt.invoiceId = invoiceShipment(state, order, entry, now);
    receipt.quoteId = order.quoteId;
  }
  order.history.push(entry);
  order.updatedAt = now;
  return receipt;
}
