import { canEdit, canOperate } from "./department-access.js";

// Orders, manufacturing and stock share a ledger. Access follows the
// specific transaction, never the page or the role selected in a filter.
const departments = new Map();
function allow(names, actions) {
  for (const action of actions) departments.set(action, names);
}
allow(
  ["Sales"],
  [
    "saveQuote",
    "sendQuote",
    "shareQuote",
    "acceptQuote",
    "reviseQuote",
    "convertQuote",
    "recordCustomerOrder",
    "editCustomerOrder",
    "cancelCustomerOrder",
  ],
);
allow(["Engineering"], ["saveConfiguration", "approveEngineering"]);
allow(["Accounting"], ["issueInvoice", "payInvoice", "closeSale"]);
allow(["Shipping"], ["fulfillCustomerOrder"]);
allow(
  ["Purchasing"],
  [
    "saveOrder",
    "saveRouteOrder",
    "draftBatches",
    "place",
    "cancel",
    "rfq",
    "startTracking",
    "saveItem",
    "archiveItem",
    "restoreItem",
  ],
);
allow(["Purchasing", "Receiving"], ["receive"]);
allow(["Purchasing", "Shipping"], ["adjust", "transferStock"]);
allow(["Assembly"], ["recordAssemblyEvent", "recordIntegration"]);
allow(
  ["Machining"],
  [
    "saveTemplate",
    "startBatch",
    "editBatch",
    "advanceBatch",
    "setReorderMaterial",
  ],
);
allow(
  ["Manufacturing"],
  [
    "releaseWorkOrder",
    "editWorkOrder",
    "cancelWorkOrder",
    "workMaterial",
    "decideWork",
    "setManufacturingOwner",
    "setManufacturingOwners",
    "recheckReplenishment",
  ],
);

export function canInventory(user, action, { internal = false, job, op } = {}) {
  if (user?.role === "admin") return true;
  if (action === "claim" || action === "advanceWorkOrder") {
    // A named specialist may be assigned a single operation. Never grant
    // authority over the job just because this person can operate a step.
    if (op) return canOperate(user, op, !!job?.assembly);
    return !!user?.teamMember && !!user?.departments?.length;
  }
  if (
    internal &&
    [
      "recordCustomerOrder",
      "cancelCustomerOrder",
      "fulfillCustomerOrder",
    ].includes(action)
  )
    return canEdit(user, "Manufacturing");
  const names = departments.get(action);
  if (!names || !canEdit(user, ...names)) return false;
  if (!job || !names.includes("Manufacturing")) return true;
  // Older plans keep revision stamps on each BOM component. Raw material
  // rows have no stamp, and planned jobs deliberately omit the full BOM.
  const assembly = !!(
    job.assembly ||
    job.assemblyPlan ||
    (job.recordType === "plannedWorkOrder" &&
      job.materials?.some((line) => Object.hasOwn(line, "releaseId")))
  );
  return (
    canEdit(user, assembly ? "Assembly" : "Machining") &&
    (!op || canOperate(user, op, assembly))
  );
}
