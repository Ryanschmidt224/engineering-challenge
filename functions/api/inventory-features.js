// Inventory, manufacturing and buying share one command ledger. Check the
// feature behind an action as well as any linked records it would change.
const labels = {
  inventory: "Inventory",
  production: "Production management",
  purchasing: "Purchasing",
  team: "Team management",
  automation: "Automatic replenishment",
};

function requireFeature(features, key) {
  if (!features[key])
    throw Object.assign(
      Error(
        "Turn on " +
          labels[key] +
          " in Website settings before making this change.",
      ),
      { status: 409 },
    );
}

export const salesActions = new Set([
  "saveQuote",
  "saveConfiguration",
  "sendQuote",
  "shareQuote",
  "acceptQuote",
  "reviseQuote",
  "convertQuote",
  "issueInvoice",
  "payInvoice",
  "closeSale",
]);

export function requireInventoryAction(features, identity, command) {
  // The public handler constructs its own identity after checking the link.
  // A customer can respond only to that revision and cannot place an order.
  if (identity.responseQuoteId) {
    if (
      command.action !== "acceptQuote" ||
      command.quoteId !== identity.responseQuoteId
    )
      throw Object.assign(Error("Quote unavailable."), { status: 403 });
    requireFeature(features, "inventory");
    requireFeature(features, "production");
    return;
  }
  // A vendor link is only a capability for one invitation. It can never
  // authorize a purchase or perform owner actions on the ledger.
  if (identity.rfqLink || command.action === "rfq") {
    if (
      !identity.admin &&
      !(
        identity.rfqLink &&
        command.action === "rfq" &&
        command.rfqId === identity.rfqLink.id &&
        ["offer", "message"].includes(command.task)
      )
    )
      throw Object.assign(Error("Owner sign-in required."), { status: 403 });
    requireFeature(features, "purchasing");
    return;
  }
  if (!identity.admin) requireFeature(features, "team");
  const check = (key) => requireFeature(features, key);
  if (salesActions.has(command.action)) {
    if (!identity.admin)
      throw Object.assign(Error("Owner sign-in required."), { status: 403 });
    check("inventory");
    check("production");
    return;
  }
  switch (command.action) {
    case "startTracking":
    case "saveItem":
    case "adjust":
    case "archiveItem":
    case "restoreItem":
    case "transferStock":
      check("inventory");
      break;
    case "saveOrder":
    case "place":
    case "cancel":
    case "receive":
      check("purchasing");
      break;
    case "setManufacturingOwner":
    case "setManufacturingOwners":
      check("team");
      break;
    case "setReorderMaterial":
    case "recheckReplenishment":
      check("automation");
      if (command.personId !== undefined) check("team");
      check("inventory");
      check("production");
      break;
    case "recordCustomerOrder":
    case "recordIntegration":
    case "editCustomerOrder":
    case "fulfillCustomerOrder":
    case "cancelCustomerOrder":
    case "recordAssemblyEvent":
    case "workMaterial":
      check("inventory");
      check("production");
      break;
    case "claim":
    case "assign":
      check("team");
      check("production");
      break;
    case "releaseWorkOrder":
      if (
        command.stockId ||
        command.planned ||
        command.plannedOrderId ||
        command.suggested ||
        command.planShortage !== undefined
      )
        check("inventory");
      check("production");
      break;
    case "decideWork":
    case "editWorkOrder":
    case "advanceWorkOrder":
    case "cancelWorkOrder":
      if (command.plannedOrderId) check("inventory");
      check("production");
      break;
    case "saveTemplate":
    case "startBatch":
    case "editBatch":
    case "advanceBatch":
      check("team");
      check("production");
      break;
    case "draftBatches":
      check("team");
      check("production");
      check("purchasing");
      break;
    case "saveRouteOrder":
      check("production");
      check("purchasing");
      break;
  }
}

// Hidden columns are not edits. Preserve their saved values even when a
// stale tab sends old form defaults. The workspace owner handles new work
// and buying in a solo shop. Never transfer an existing person's duties here.
export function prepareInventoryAction(features, directory, state, command) {
  if (
    command.action === "saveItem" &&
    command.item &&
    typeof command.item === "object"
  ) {
    const input = { ...command.item };
    command.item = input;
    const prior = state.items.find((row) => row.id === input.id);
    if (!features.purchasing) {
      input.vendorId = prior?.vendorId;
      input.unitCents = prior?.unitCents;
      delete input.leadDays;
    }
    if (!features.purchasing && !features.production) {
      delete input.targetStock;
      delete input.minOrderQty;
      delete input.orderMultiple;
    }
    if (!features.purchasing || !features.automation) {
      delete input.purchaseQty;
      delete input.buyerId;
    } else if (!features.team) {
      input.buyerId =
        prior?.buyerId || (input.purchaseQty ? directory.ownerPersonId : "");
    }
    if (!features.production) {
      delete input.sellCents;
      delete input.committed;
      delete input.reorderQty;
    }
  }
  if (command.action === "editWorkOrder") {
    if (!features.team) {
      delete command.assigneeId;
      delete command.department;
    }
    if (!features.purchasing) {
      delete command.vendorId;
      delete command.vendor;
    }
  }
  if (
    (command.action === "saveOrder" || command.action === "saveRouteOrder") &&
    command.order &&
    typeof command.order === "object" &&
    !features.team
  ) {
    const prior = state.orders.find((order) => order.id === command.order.id);
    command.order = {
      ...command.order,
      buyerId: prior?.buyerId || directory.ownerPersonId,
    };
  }
}

const stockJob = (job) => job.stockId || job.materials?.length;
const stockRoute = (route) =>
  route.stockId || route.steps.some((step) => step.kind === "stock");

export function pausedRoute(features, route) {
  if (features?.production === false) return "production";
  if (features?.team === false) return "team";
  if (features?.inventory === false && stockRoute(route)) return "inventory";
  if (
    features?.purchasing === false &&
    (route.vendorId ||
      route.vendor ||
      route.orderId ||
      route.steps.some((step) =>
        ["buy", "deliver", "ready", "pickup"].includes(step.kind),
      ))
  )
    return "purchasing";
  return "";
}

// Service lines can indirectly advance a production job or stock movement.
// Use the same dependency checks for My Work and command admission.
export function orderDependencies(features, state) {
  const tracked = (rows, predicate) =>
    features?.inventory === false
      ? new Set(rows.filter(predicate).map((row) => row.id))
      : null;
  const jobs = tracked(state.workOrders || [], stockJob);
  const batches = tracked(state.batches || [], stockRoute);
  return (order) => {
    if (features?.production === false && order.routeOrder) return "production";
    if (features?.team === false && order.lines.some((line) => line.batchId))
      return "team";
    if (
      features?.inventory === false &&
      order.lines.some(
        (line) =>
          line.stockId ||
          jobs.has(line.workOrderId) ||
          batches.has(line.batchId),
      )
    )
      return "inventory";
    return "";
  };
}

// Reject the whole command so a paused stock movement is never lost while
// advancing a job. Check both versions so a stale edit cannot unlink stock.
export function guardInventoryEffects(features, state, snapshot) {
  if (
    features.inventory &&
    features.production &&
    features.purchasing &&
    features.team
  )
    return;
  function check(kind, paused) {
    for (const row of state[kind]) {
      const old = snapshot.get(kind + row.id);
      if (old === JSON.stringify(row)) continue;
      const feature = paused(row) || (old && paused(JSON.parse(old)));
      if (feature) requireFeature(features, feature);
    }
  }
  if (!features.inventory) {
    for (const kind of ["items", "movements", "customerOrders"])
      check(kind, () => "inventory");
  }
  if (!features.production || !features.inventory) {
    check("workOrders", (job) =>
      !features.production ? "production" : stockJob(job) && "inventory",
    );
  }
  for (const kind of ["batches", "templates"])
    check(kind, (route) => pausedRoute(features, route));
  check(
    "orders",
    features.purchasing
      ? orderDependencies(features, state)
      : () => "purchasing",
  );
}
