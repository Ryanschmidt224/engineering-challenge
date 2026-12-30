import { matchesRelease } from "../../assets/revision-stock.js";
// Calendar commitments are days in the shop, not instants. Validate the
// civil date and retain it verbatim to avoid moving midnight across zones.
import { usesStock, orderStockLines } from "../../assets/order-schedule.js";
import { priorityLabels } from "../../assets/manufacturing/lead-time.js";
import {
  closed,
  units,
  scale,
  buildStockTotals,
} from "../../assets/work-order-stock.js";
import { materialBin, changeMaterials } from "./work-materials.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

export function scheduleDate(value, label, required = true) {
  if (!required && (value === undefined || value === "")) return "";
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    fail("Enter a valid " + label + ".");
  return value;
}

export function scheduleWork(
  state,
  job,
  schedule,
  defaultPriority = "standard",
) {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule))
    fail("Choose a build reason and schedule.");
  const priority = schedule.priority ?? job.priority ?? defaultPriority;
  if (typeof priority !== "string" || !Object.hasOwn(priorityLabels, priority))
    fail("Choose a valid build priority.");
  const buildReason = schedule.buildReason ?? job.buildReason ?? "stock";
  if (!["stock", "customer", "internal"].includes(buildReason))
    fail("Choose a build reason.");
  const internal = buildReason === "internal";
  const source = job.outputSourceId || job.stockId;
  // Editing just a priority must not clear an existing deadline or link.
  // A change of reason, however, requires the new reason's own fields.
  const prior = buildReason === job.buildReason ? job : {};
  const purpose = internal ? (schedule.purpose ?? prior.purpose) : "";
  if (internal && !["prototype", "tooling", "other"].includes(purpose))
    fail("Choose prototype, tooling or other.");
  if (job.autoRelease && internal)
    fail("A replenishment job must produce inventory.");
  const targetDate = scheduleDate(
    schedule.targetDate ?? prior.targetDate,
    "target date",
    internal,
  );
  let dueDate = "",
    customerOrderId = "",
    customerReference = "";
  if (buildReason === "customer") {
    const sale = state.customerOrders?.find(
      (s) => s.id === (schedule.customerOrderId ?? prior.customerOrderId),
    );
    if (
      !sale ||
      sale.source !== "customer" ||
      sale.serviceOnly ||
      !usesStock(sale, source) ||
      units(sale.quantity) <= units(sale.fulfilled) + units(sale.cancelled)
    )
      fail("Choose an open customer order for this stock item.", 409);
    const promised = orderStockLines(sale).find(
      (line) => line.stockId === source,
    );
    if (!matchesRelease(promised, job))
      fail(
        "This build does not match the revision promised on the customer order.",
        409,
      );
    if (!sale.dueDate)
      fail("Set the due date on the customer order first.", 409);
    dueDate = scheduleDate(sale.dueDate, "customer due date");
    customerOrderId = sale.id;
    customerReference = sale.reference;
  } else if (internal)
    dueDate = scheduleDate(schedule.dueDate ?? prior.dueDate, "due date");
  else if (schedule.dueDate) fail("Use a target date for a build to stock.");
  if (dueDate && targetDate > dueDate)
    fail("The target date must be on or before the due date.");
  // Internal tooling consumes inputs, but it must never ship as sellable stock.
  // Keep its source separately so planning can still resolve the correct BOM.
  Object.assign(job, {
    buildReason,
    purpose,
    targetDate,
    dueDate,
    customerOrderId,
    customerReference,
    priority,
    stockId: internal ? "" : source,
    outputSourceId: internal ? source : "",
  });
}

export function rescheduleCustomer(state, order, input, now) {
  if (order.source !== "customer")
    fail("Only customer orders have a customer due date.");
  const dueDate = scheduleDate(input, "customer due date");
  const event = { kind: "reschedule", previous: order.dueDate || "", dueDate };
  // A change to a customer's promise follows linked work, never history.
  for (const job of [...state.workOrders, ...(state.plannedOrders || [])]) {
    if (
      job.customerOrderId !== order.id ||
      closed(job) ||
      (job.recordType === "plannedWorkOrder" && job.releasedAt)
    )
      continue;
    if (job.targetDate > dueDate)
      fail(
        "Move the target date on " +
          job.number +
          " before this new due date first.",
        409,
      );
    job.dueDate = dueDate;
    job.updatedAt = now;
  }
  order.dueDate = dueDate;
  return event;
}

// A plan holds only the material requirements and revision identifiers.
// Always rebuild the routing on release so no photos, instructions or
// approvals are copied into what may remain a long-lived proposal.
function materials(state, job) {
  if (job.assembly)
    return job.assembly.components.map(
      ({ stockId, partName: name, unit, required, releaseId, level }) => ({
        releaseId,
        level,
        stockId,
        name,
        unit,
        required,
      }),
    );
  const rule = state.reorderMaterials?.find(
    (r) => r.stockId === (job.stockId || job.outputSourceId),
  );
  if (!rule?.materialStockId) return [];
  const item = state.items.find(
    (i) => i.id === rule.materialStockId && !i.archived,
  );
  if (!item || item.unit !== rule.unit)
    fail("Review the material and unit for this build.", 409);
  // Multiplication can exceed safe integer precision before conversion back
  // to ledger units. Never round away a fractional material requirement.
  const total = BigInt(units(rule.perPiece)) * BigInt(units(job.quantity));
  if (total <= 0n || total > 100000000000000000n || total % BigInt(scale))
    fail("Review the material quantity for this batch.");
  const required = Number(total / BigInt(scale)) / scale;
  if (item.unit.trim().toLowerCase() === "pcs" && !Number.isInteger(required))
    fail("The material requirement must be a whole number of pieces.");
  return [{ stockId: item.id, name: item.name, unit: item.unit, required }];
}

export function planWork(state, job, command) {
  if (!job.stockId && !job.outputSourceId)
    fail("Track the part in inventory to plan this work.");
  if (job.processModified)
    fail("Choose saved manufacturing instructions to plan work.");
  const plans = (state.plannedOrders ??= []);
  const { operations, templates, assembly, releaseFiles, ...fields } = job;
  const plan = {
    ...fields,
    recordType: "plannedWorkOrder",
    ...(assembly && { assemblyPlan: true }),
    number: "PLAN-" + (1001 + plans.length),
    materials: materials(state, job),
    allowReviewHolds: command.allowReviewHolds === true,
  };
  plans.push(plan);
  return { plannedOrderId: plan.id };
}

export function readyPlan(state, plan, now) {
  // A later plan may see plenty physically on hand while a sale or an
  // earlier plan needs the same material. Honor that queue on release.
  const allocated = buildStockTotals(state).planAllocations.get(plan.id);
  for (const row of plan.materials)
    if (units(allocated?.get(row.stockId)) < units(row.required))
      fail(
        "Waiting for " +
          row.name +
          ". Check available stock and earlier plans.",
        409,
      );
  plan.releasedAt = now;
  return {
    ...(plan.fromParts
      ? { partId: plan.partId }
      : { projectId: plan.projectId, itemId: plan.itemId }),
    occurrenceId: plan.occurrenceId,
    projectRevision: plan.sourceRevision,
    stockId: plan.stockId || plan.outputSourceId,
    quantity: plan.quantity,
    expectedReleaseId: plan.releaseId || "",
    allowReviewHolds: plan.allowReviewHolds,
    schedule: plan,
    plannedOrderId: plan.id,
  };
}

export function reservePlannedMaterials(state, job, team, now, plan) {
  const rows = materials(state, job);
  if (
    plan &&
    (rows.length !== plan.materials.length ||
      rows.some(
        (row) =>
          !plan.materials.some(
            (old) =>
              old.stockId === row.stockId &&
              old.unit === row.unit &&
              old.required === row.required &&
              (old.level == null ||
                (old.level === row.level && old.releaseId === row.releaseId)),
          ),
      ))
  )
    fail(
      "The material requirements changed. Cancel the plan and review a new one.",
      409,
    );
  if (job.assembly || !rows.length) return;
  for (const { stockId, required: quantity, name } of rows) {
    const bin = materialBin(
      state,
      state.items.find((i) => i.id === stockId),
      quantity,
    );
    changeMaterials(
      state,
      { kind: "reserve", workOrderId: job.id, stockId, quantity },
      team,
      now,
    );
    Object.assign(job.materials.at(-1), { name, location: bin.location });
  }
  job.plannedMaterial = true;
}
