import { canInventory } from "../../assets/inventory-access.js";
import { canEdit, canOperate } from "../../assets/department-access.js";

// Read the current team entry on each request. Never use a buyer ID,
// client-selected profile or department included with the command.
export function inventoryAccess(identity) {
  if (identity.admin) return { role: "admin", personId: identity.personId };
  const person = identity.directory?.people?.find(
    (p) => p.id === identity.personId && !p.archived,
  );
  return {
    role: "member",
    teamMember: !!person,
    personId: person?.id,
    departments: person?.departments || [],
  };
}
export function requireAccess(allowed) {
  if (!allowed)
    throw Object.assign(
      Error(
        "You can view this record. Your department cannot make this change.",
      ),
      { status: 403 },
    );
}
export const purchasing = (identity) =>
  canEdit(inventoryAccess(identity), "Purchasing");
export const canProduce = (identity, assembly) =>
  canEdit(inventoryAccess(identity), assembly ? "Assembly" : "Machining");

export function requireTransaction(identity, command) {
  const user = inventoryAccess(identity);
  const { action } = command;
  if (action === "rfq" && command.task === "approveEngineering")
    return requireAccess(canInventory(user, "approveEngineering"));
  // Claim admission is stricter: the task handler matches the exact
  // current department, person and unclaimed status in one check.
  if (action === "claim") return;
  // A shipment and an internal issue use the same command. Admit either
  // department here, then resolve the saved order below before writing.
  requireAccess(
    canInventory(user, action, {
      internal:
        command.action === "recordCustomerOrder" &&
        command.source === "internal",
    }) ||
      (["cancelCustomerOrder", "fulfillCustomerOrder"].includes(action) &&
        canInventory(user, action, { internal: true })),
  );
}

export function requireInventoryTarget(identity, command, state) {
  if (identity.admin || identity.responseQuoteId || identity.rfqLink) return;
  const user = inventoryAccess(identity);
  const { action } = command;
  if (["cancelCustomerOrder", "fulfillCustomerOrder"].includes(action)) {
    const order = state.customerOrders.find(
      (o) => o.id === command.customerOrderId,
    );
    requireAccess(
      canInventory(user, action, { internal: order?.source === "internal" }),
    );
    return;
  }
  if (
    [
      "advanceWorkOrder",
      "editWorkOrder",
      "cancelWorkOrder",
      "workMaterial",
      "decideWork",
    ].includes(action)
  ) {
    if (action === "decideWork" && command.batchId)
      return requireAccess(canProduce(identity, false));
    const job =
      command.plannedOrderId &&
      ["editWorkOrder", "cancelWorkOrder"].includes(action)
        ? state.plannedOrders.find((p) => p.id === command.plannedOrderId)
        : state.workOrders.find((j) => j.id === command.workOrderId);
    if (!job) return; // The handler reports the unavailable record.
    const op = job.operations?.find((o) => o.id === command.opId);
    requireAccess(canInventory(user, action, { job, op }));
    // Editing the whole process can reorder or remove steps. A person
    // who owns only one step must not be able to rewrite its neighbours.
    if (action === "editWorkOrder" && command.process)
      requireAccess(
        job.operations?.every((step) => canOperate(user, step, !!job.assembly)),
      );
  }
}
