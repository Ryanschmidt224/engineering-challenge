import { canProduce, requireAccess } from "./inventory-access.js";
import { checkOrderDrawing } from "./work-order-drawings.js";
import {
  scheduleWork,
  planWork,
  readyPlan,
  reservePlannedMaterials,
} from "./work-schedule.js";
// One released copy of the part's routing owns its own handoffs. The enclosing
// inventory commit guards both the order and its final stock movement on retry.
import {
  routedTo,
  departmentName,
} from "../../assets/manufacturing/departments.js";
import {
  priorityLabels,
  timingDefaults,
} from "../../assets/manufacturing/lead-time.js";
import { repeatSetup } from "./work-order-repeat.js";
import { blankSetup, changeProcess } from "./work-order-process.js";
import { availableQueue, changeAssignment } from "./task-routing.js";
import { matchStock } from "../../assets/inventory-client.js";
import {
  canReleaseWorkOrder,
  manufacturingReferences,
} from "../../assets/manufacturing/model.js";
import {
  operationStarted,
  operationStatus,
  resolveEntry,
} from "../../assets/manufacturing/workflow.js";
import { projectNumber } from "../../assets/project-identity.js";
import {
  materialReadiness,
  stockPosition,
} from "../../assets/work-order-stock.js";
import { assemblyForRelease, reserveAssembly } from "./assembly-bom.js";
import { changeMaterials } from "./work-materials.js";
import { finishAssembly, requireAssemblyInputs } from "./assembly-trace.js";
import { applyInventory } from "./inventory-model.js";
import { productionDesign, productionRef } from "./inventory-parts.js";
import { inventorySource } from "./inventory-source.js";
import { itemContext, ownedProject, uuid } from "./project-state.js";
import { validateRouteSources } from "./route-batches.js";
import { assignment } from "./route-tasks.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
const key = (value) => value.normalize("NFKC").trim().toLowerCase();
const open = (order) =>
  !order.completedAt && !order.cancelledAt && !order.scrappedAt;
const current = (order) =>
  order.operations.find((op) => op.progress?.stage !== "completed");

function quantity(value, unit, max = 1e9) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > max ||
    Math.round(value * 10000) / 10000 !== value
  )
    fail(
      "Enter a quantity between 0 and " +
        max +
        " with up to four decimal places.",
    );
  if (key(unit) === "pcs" && !Number.isInteger(value))
    fail("Enter a whole number of pieces.");
  return value;
}

function stockForRelease(state, source, command, team, now) {
  if (team.features?.inventory === false) return "";
  const stock = matchStock(state, source, true, command.stockId);
  if (stock?.archived)
    fail("Restore the stock item before releasing work.", 409);
  if (command.stockId && stock?.id !== command.stockId)
    fail("Choose the stock record for this part and unit.", 409);
  if (
    command.suggested &&
    (!stock || !stockPosition(state, stock).needsReorder)
  )
    fail("The reorder point is already covered. Refresh inventory.", 409);
  if (stock) return stock.id;
  // A one-off build may deliberately skip inventory. Do not silently change
  // that decision if a stock record is created after this order is released.
  if (command.trackStock === false) return "";
  // Match by part identity and unit. Duplicate SKU text never authorizes a link.
  const sku =
    source.sku.length <= 120 &&
    !state.items.some((item) => key(item.sku) === key(source.sku))
      ? source.sku
      : "";
  return applyInventory(
    state,
    {
      action: "saveItem",
      item: { ...source, sku, made: true },
    },
    team,
    now,
  ).itemId;
}

// A released routing is immutable. Apply a later directory handoff when
// copying an assignment into a new job, including older pinned revisions.
function operationsForRelease(plan, team, releasedAt) {
  if (!canReleaseWorkOrder(plan))
    fail(
      "Save a manufacturing setup with named operations before releasing work.",
      409,
    );
  return structuredClone(plan.operations).map((op) => {
    // Keep the batch's original assumptions if a future preset changes.
    const defaults = timingDefaults(op);
    if (defaults.standard !== undefined)
      op.timing = { ...defaults, ...op.timing };
    op.sourceOpId = op.id;
    op.id = crypto.randomUUID();
    delete op.progress;
    delete op.drawingCheck;
    for (const [field, entries] of [
      ["assignee", team.people],
      ["vendor", team.vendors],
    ]) {
      let entry = resolveEntry(entries, op[field + "Id"], op[field]);
      if (field === "assignee" && entry?.transferredTo) {
        const visited = new Set();
        while (
          entry?.transferredTo &&
          !visited.has(entry.id) &&
          (entry.archived || (releasedAt && releasedAt <= entry.transferredAt))
        ) {
          visited.add(entry.id);
          entry = entries.find((person) => person.id === entry.transferredTo);
        }
      }
      if (entry && !entry.archived) {
        op[field + "Id"] = entry.id;
        op[field] = entry.name;
      }
    }
    if (team.features?.team === false) {
      const person = team.people.find(
        (p) => p.id === team.ownerPersonId && !p.archived,
      );
      if (!person)
        fail("Choose an active workspace owner before releasing work.", 409);
      op.assigneeId = person.id;
      op.assignee = person.name;
      delete op.department;
    }
    return op;
  });
}

async function release(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
  automatic = null,
) {
  const { projectId, itemId, occurrenceId, fromParts } = await productionRef(
    db,
    identity.ownerId,
    command,
  );
  const { projectRevision } = command;
  if (
    ![projectId, itemId].every(uuid) ||
    (!uuid(occurrenceId) && !(fromParts && occurrenceId === null))
  )
    fail("Choose a saved, active part placement.");
  const project = await ownedProject(db, projectId, identity.ownerId);
  if (
    (!automatic && project.revision !== projectRevision) ||
    (revisions.has(projectId) && revisions.get(projectId) !== project.revision)
  )
    fail(
      "The project changed. Review the current setup before releasing work.",
      409,
    );
  revisions.set(projectId, project.revision);
  const { item, occurrence } = await itemContext(db, projectId, itemId, {
    occurrenceId,
  });
  // A release can arrive via a plan or a direct link. Authorize the
  // saved item, not a client-supplied flag. Stock automation is system work.
  if (!automatic) requireAccess(canProduce(identity, item.is_assembly));
  const { unit } = occurrence;
  await validateRouteSources(
    db,
    identity.ownerId,
    [
      {
        projectId,
        itemId,
        occurrenceId,
        unit,
        fromParts,
        partId: command.partId,
      },
    ],
    revisions,
  );
  const source = await inventorySource(
    db,
    identity.ownerId,
    {
      projectId,
      itemId,
      partId: command.partId,
      unit,
    },
    { projectBuild: !fromParts },
  );
  const qty = quantity(command.quantity, unit);
  if (!qty) fail("Enter a quantity greater than zero.");
  const design = await productionDesign(db, project, item, revisions, command);
  if (automatic && !design.release)
    fail(
      "Release the part revision and approve its operations before automatic production.",
      409,
    );
  const blank = command.firstOperation !== undefined;
  const repeat = command.sourceWorkOrderId !== undefined;
  if (
    (blank || repeat) &&
    ((blank && repeat) ||
      design.release ||
      automatic ||
      item.is_assembly ||
      item.fields.manufacturing?.workOrders === false ||
      (item.fields.manufacturing &&
        !item.fields.manufacturing.workOrders &&
        item.fields.manufacturing.operations.length))
  )
    fail("Use the saved setup for this work order.");
  const previous =
    repeat &&
    repeatSetup(
      state,
      command.sourceWorkOrderId,
      { projectId, itemId, occurrenceId, partId: source.partId, unit },
      item,
      team,
    );
  const plan = previous
    ? previous.plan
    : blank
      ? blankSetup(command.firstOperation, team)
      : design.release
        ? design.release.manufacturing
        : item.fields.manufacturing;
  const operations = operationsForRelease(
    plan,
    team,
    design.release?.createdAt,
  );
  if (automatic) {
    // Only the initial operation is routed to the manufacturing owner.
    // The signed setup and all subsequent handoffs retain their own assignments.
    operations[0].assigneeId = automatic.id;
    operations[0].assignee = automatic.name;
  }
  if (design.release) {
    const approved = new Set(
      design.release.operations
        .filter((op) => op.approvedAt)
        .map((op) => op.id),
    );
    for (const op of operations)
      if (!approved.has(op.sourceOpId)) op.awaitingApproval = true;
  }
  const refs = new Set(manufacturingReferences(plan, "instructions"));
  const templates = (
    previous
      ? previous.templates
      : design.release
        ? design.release.templates
        : JSON.parse(project.overview || "{}").manufacturingTemplates || []
  ).filter((t) => refs.has(t.id));
  if (templates.length !== refs.size)
    fail("Review the missing setup instructions first.", 409);
  const assembly = item.is_assembly
    ? await assemblyForRelease(
        db,
        project,
        occurrence,
        design,
        state,
        team,
        qty,
      )
    : null;
  const stockId = stockForRelease(state, source, command, team, now);
  if (assembly && !stockId)
    fail("Track finished assembly stock before releasing work.", 409);
  // Work orders, including cancellations, are retained in this owner's ledger.
  const order = {
    id: crypto.randomUUID(),
    ...(automatic && { autoRelease: true, manufacturingOwnerId: automatic.id }),
    number: "WO-" + (1001 + state.workOrders.length),
    projectId,
    itemId,
    occurrenceId,
    partId: source.partId,
    ...(fromParts && { fromParts }),
    ...(assembly && { assembly }),
    ...((blank || repeat) && { processModified: true }),
    ...(repeat && { sourceWorkOrderId: command.sourceWorkOrderId }),
    sourceRevision: project.revision,
    projectName: project.name,
    projectNumber: projectNumber(project),
    ...design.stamp,
    admissionLevel:
      design.release?.admissionLevel ?? design.release?.level ?? 0,
    partName: design.item.name,
    partNumber: design.item.part_number,
    ...(design.item.fields.variant?.original
      ? {
          originalPart: {
            partNumber: design.item.fields.variant.original.part_number,
            revision: design.item.fields.variant.original.revision_level,
          },
        }
      : {}),
    unit,
    productId: source.productId,
    stockId,
    quantity: qty,
    operations,
    templates,
    rate: plan.rate,
    good: null,
    createdAt: now,
    createdBy: team.actorName,
    updatedAt: now,
    completedAt: "",
    cancelledAt: "",
  };
  scheduleWork(
    state,
    order,
    command.schedule === undefined ? {} : command.schedule,
    plan.priority || "standard",
  );
  if (command.planned === true) return planWork(state, order, command);
  if (command.plannedOrderId) order.plannedOrderId = command.plannedOrderId;
  state.workOrders.push(order);
  // The stock item determines material needs regardless of routing choice.
  // Automatic replenishment reserves its inputs separately.
  if (!automatic)
    reservePlannedMaterials(
      state,
      order,
      team,
      now,
      command.plannedOrderId ? command.schedule : null,
    );
  if (assembly) reserveAssembly(state, order, team, now);
  return { workOrderId: order.id };
}

// This path is internal to inventory admission. No client-supplied assignment,
// release override, draft revision or acknowledgment can bypass review.
export async function releaseForDemand(
  db,
  identity,
  state,
  stock,
  person,
  team,
  now,
  revisions,
) {
  return release(
    db,
    identity,
    state,
    {
      action: "releaseWorkOrder",
      partId: stock.partId,
      stockId: stock.id,
      quantity: stock.reorderQty,
      suggested: true,
    },
    team,
    now,
    revisions,
    person,
  );
}

function issueReserved(state, order, op, team, now, inputs) {
  if (
    (!order.autoRelease && !order.assembly && !order.plannedMaterial) ||
    op !== current(order) ||
    !order.materials?.some((line) => line.reserved > 0)
  )
    fail("There is no reserved material for this operation.", 409);
  const labels = new Map();
  if (order.assembly) {
    if (!Array.isArray(inputs))
      fail("Enter the component lots or serial numbers first.");
    for (const input of inputs) {
      if (!input?.stockId || labels.has(input.stockId))
        fail("Provide a single entry for each component.");
      const { lot, serial, serials, vendor, certificate } = input;
      labels.set(input.stockId, { lot, serial, serials, vendor, certificate });
    }
  }
  for (const line of order.materials) {
    if (!line.reserved) continue;
    changeMaterials(
      state,
      {
        ...labels.get(line.stockId),
        workOrderId: order.id,
        stockId: line.stockId,
        kind: "consume",
        quantity: line.reserved,
        location: line.location,
      },
      team,
      now,
    );
  }
}

// An operation may be on a shared PO. A completed line stays received even
// when the rest of the PO is cancelled. An abandoned draft releases its lock.
function linkedLine(state, order, op) {
  for (const po of state.orders) {
    const line = po.lines.find(
      (l) => l.workOrderId === order.id && l.opId === op.id,
    );
    if (line && (po.status !== "cancelled" || line.received === line.quantity))
      return line;
  }
}

function priorityLocked(state, order, op) {
  // Draft POs are created automatically at release. A buyer can still
  // compare rush estimates until the PO is actually placed.
  const placed =
    op.source === "outside" &&
    state.orders.some(
      (po) =>
        po.status !== "draft" &&
        po.status !== "cancelled" &&
        po.lines.some(
          (line) => line.workOrderId === order.id && line.opId === op.id,
        ),
    );
  return op.progress || placed || op.workStatus === "In progress";
}

function edit(state, order, op, command, team) {
  if (op.progress?.stage === "completed")
    fail("Completed operations cannot be changed.", 409);
  // A correction or handoff can clear status and actuals. Keep evidence of
  // the start so it cannot retroactively unlock the routing or a prior step.
  const started = operationStarted(op);
  const owner = op.assigneeId,
    queue = op.department;
  const locked = op.progress || linkedLine(state, order, op);
  if (command.operationPriority !== undefined) {
    if (priorityLocked(state, order, op))
      fail(
        "Priority is locked after ordering or starting this operation.",
        409,
      );
    const priority = command.operationPriority;
    if (priority === "") delete op.priority;
    else if (
      typeof priority === "string" &&
      Object.hasOwn(priorityLabels, priority)
    )
      op.priority = priority;
    else fail("Choose a valid operation priority.");
  }
  if (
    command.department !== undefined &&
    command.department !== (op.department || "")
  ) {
    if (locked)
      fail(
        "The assignment is locked after ordering or starting this operation.",
        409,
      );
    const department = departmentName(command.department);
    if (department) op.department = department;
    else delete op.department;
  }
  for (const [field, entries] of [
    ["assignee", team.people],
    ["vendor", team.vendors],
  ]) {
    const id = field + "Id";
    let value = command[id],
      name = "";
    if (field === "vendor" && command.vendor !== undefined) {
      if (
        value !== "" ||
        typeof command.vendor !== "string" ||
        command.vendor.length > 180 ||
        /[\x00-\x1f\x7f]/.test(command.vendor)
      )
        fail("Choose a vendor or enter a name of up to 180 characters.");
      name = command.vendor.trim().replace(/\s+/g, " ");
      // Only unmatched names are one-offs. Existing names and aliases must
      // follow the same archive and purchase order rules as selected IDs.
      value = resolveEntry(entries, "", name)?.id || "";
    }
    if (
      value === undefined ||
      (value === (op[id] || "") && (value || name === (op[field] || "")))
    )
      continue;
    if (locked)
      fail(
        "The assignment is locked after ordering or starting this operation.",
        409,
      );
    if (field === "vendor" && op.source !== "outside")
      fail("Only outside operations have vendors.");
    const entry =
      value === "" ? null : entries.find((e) => e.id === value && !e.archived);
    if (value !== "" && !entry) fail("Choose an active " + field + ".");
    // A one-off shop has not agreed to the previous vendor’s rush terms.
    if (field === "vendor") delete op.timing;
    op[field] = entry?.name || name;
    if (entry) op[id] = entry.id;
    else delete op[id];
  }
  if (owner !== op.assigneeId || queue !== op.department) delete op.workStatus;
  else if (command.workStatus !== undefined) {
    if (
      op !== current(order) ||
      op.reviewHold ||
      order.reviewHold ||
      !["Assigned", "Acknowledged", "In progress", "On hold"].includes(
        command.workStatus,
      )
    )
      fail("Choose a valid status for the current active operation.");
    op.workStatus = command.workStatus;
  }
  for (const field of ["minutes", "actualCost"]) {
    const value = command[field];
    if (value === undefined) continue;
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1e9))
      fail("Use a nonnegative time or cost up to 1,000,000,000.");
    op[field] = value;
  }
  if (command.note !== undefined) {
    if (
      typeof command.note !== "string" ||
      command.note.length > 2000 ||
      command.note.includes("\0")
    )
      fail("Use up to 2,000 characters for the operation note.");
    op.note = command.note.trim();
  }
  if (started || operationStarted(op)) op.workStarted = true;
}

// The completion check can be cleared only on an open job, before any
// downstream operation has started or been committed to a purchase order.
// Keep prior OSV order and receipt events intact. Never reverse stock.
function reopen(state, order, op, team, now) {
  const events = op.progress?.events;
  if (
    op.progress?.stage !== "completed" ||
    events?.at(-1)?.stage !== "completed" ||
    order.operations
      .slice(order.operations.indexOf(op) + 1)
      .some(
        (later) => operationStarted(later) || linkedLine(state, order, later),
      )
  )
    fail(
      "Only the last completed operation can be reopened before later work starts.",
      409,
    );
  (order.reopenedOperations ??= []).push({
    opId: op.id,
    completed: events.pop(),
    at: now,
    by: team.actorName,
  });
  if (events.length) op.progress.stage = events.at(-1).stage;
  else delete op.progress;
}

function advance(state, order, op, command, team, now) {
  const { transition } = command;
  const status = operationStatus(order.operations, op);
  if (!status.action || status.action !== transition)
    fail("Review the current operation before recording progress.", 409);
  const { blocked } = assignment(team, op);
  if (blocked) fail(blocked, 409);
  const linked = linkedLine(state, order, op);
  if (
    linked &&
    (transition !== "complete" || linked.received !== linked.quantity)
  )
    fail("Receive the outstanding items on the purchase order first.", 409);
  const finish = transition === "complete" && op === order.operations.at(-1);
  // Older orders may have received a complete PO line for only part of
  // the job. Check previous outside steps as well before crediting stock.
  if (transition === "complete") {
    const steps = finish ? order.operations : [op];
    for (const step of steps) {
      if (step.source !== "outside") continue;
      const line = step === op ? linked : linkedLine(state, order, step);
      if (
        line &&
        (line.quantity !== order.quantity || line.received !== order.quantity)
      )
        fail(
          "The outside operation needs accepted receipts for the full work order quantity. Review the linked purchase order.",
          409,
        );
    }
  }
  if (finish) {
    const good = quantity(
      command.good === undefined ? order.quantity : command.good,
      order.unit,
      order.quantity,
    );
    finishAssembly(state, order, command.trace, good, team, now);
    if (good && order.stockId) {
      applyInventory(
        state,
        {
          action: "adjust",
          itemId: order.stockId,
          delta: good,
          reason: "Production · " + order.number,
        },
        team,
        now,
      );
      if (order.assembly) {
        const movement = state.movements.at(-1);
        movement.workOrderId = order.id;
        movement.workOrderNumber = order.number;
        order.trace.movementId = movement.id;
      }
    }
    order.good = good;
    order.completedAt = now;
    order.completedBy = team.actorName;
  }
  const stage = {
    order: "ordered",
    receive: "received",
    complete: "completed",
  }[transition];
  op.progress = {
    stage,
    events: [
      ...(op.progress?.events || []),
      { stage, at: now, by: team.actorName },
    ],
  };
}

// Apply only to a validated, open operation. Authentication, revision and
// routing checks stay in applyWorkOrder, outside the pure ledger transition.
export function advanceReleasedWork(state, order, op, command, team, now) {
  if (command.transition === "issue")
    issueReserved(state, order, op, team, now, command.inputs);
  else {
    requireAssemblyInputs(order);
    if (materialReadiness(order).issue)
      fail("Record material use before advancing this operation.", 409);
    advance(state, order, op, command, team, now);
  }
}

export async function applyWorkOrder(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
) {
  const { action, workOrderId, opId } = command;
  if (!["advanceWorkOrder", "claim"].includes(action))
    requireAccess(canProduce(identity, false) || canProduce(identity, true));
  if (command.plannedOrderId !== undefined) {
    const plan = state.plannedOrders?.find(
      (p) => p.id === command.plannedOrderId,
    );
    if (!plan || !open(plan) || plan.releasedAt || workOrderId !== undefined)
      fail("This plan is closed or unavailable.", 409);
    plan.updatedAt = now;
    if (action === "cancelWorkOrder") {
      plan.cancelledAt = now;
      plan.cancelledBy = team.actorName;
    } else if (action === "editWorkOrder")
      scheduleWork(state, plan, command.schedule);
    else if (action === "releaseWorkOrder") {
      // Reconstruct the whole command server-side. The plan and the actual
      // reservation commit together, or the pending plan stays unchanged.
      const result = await release(
        db,
        identity,
        state,
        readyPlan(state, plan, now),
        team,
        now,
        revisions,
      );
      plan.workOrderId = result.workOrderId;
      return { ...result, plannedOrderId: plan.id };
    } else fail("Choose a plan action.");
    return { plannedOrderId: plan.id };
  }
  if (action === "releaseWorkOrder")
    return release(db, identity, state, command, team, now, revisions);

  const order = state.workOrders.find((o) => o.id === workOrderId);
  const op = order?.operations.find((o) => o.id === opId);
  if (
    !identity.admin &&
    ["advanceWorkOrder", "claim"].includes(action) &&
    (!order ||
      !open(order) ||
      !identity.personId ||
      !op ||
      op !== current(order) ||
      (action === "claim"
        ? !availableQueue(identity, op, true)
        : !team.people.some(
            (person) =>
              person.id === identity.personId &&
              !person.archived &&
              op.assigneeId === person.id,
          )))
  )
    fail("Task unavailable.", 404);
  if (!order || !open(order))
    fail("This work order is closed or unavailable.", 409);
  await validateRouteSources(db, identity.ownerId, [order], revisions);
  if (order.stockId && !matchStock(state, order, false, order.stockId))
    fail("Restore the stock item for this work order.", 409);
  if (action === "cancelWorkOrder") {
    if (
      state.orders.some(
        (po) =>
          ["draft", "ordered", "partial"].includes(po.status) &&
          po.lines.some(
            (l) => l.workOrderId === workOrderId && l.received < l.quantity,
          ),
      )
    )
      fail(
        "Resolve open purchase order lines before cancelling this work order.",
        409,
      );
    order.cancelledAt = now;
    order.cancelledBy = team.actorName;
  } else if (action === "editWorkOrder") {
    if (command.notes !== undefined) {
      if (
        typeof command.notes !== "string" ||
        command.notes.length > 2000 ||
        command.notes.includes("\0")
      )
        fail("Use up to 2,000 characters for the work order notes.");
      order.notes = command.notes.trim();
    }
    if (command.schedule !== undefined) {
      const prior = order.priority || "standard";
      scheduleWork(state, order, command.schedule);
      // New priorities affect future steps. Preserve an inherited commitment
      // once the shop has started it or the vendor has received an order.
      if (order.priority !== prior)
        for (const step of order.operations)
          if (!step.priority && priorityLocked(state, order, step))
            step.priority = prior;
    } else if (command.process !== undefined)
      await changeProcess(db, state, order, command.process, team, linkedLine);
    else if (
      opId !== undefined ||
      command.notes === undefined ||
      command.reopen === true
    ) {
      if (!op) fail("Choose an operation from this work order.", 409);
      if (command.reopen === true) reopen(state, order, op, team, now);
      else {
        edit(state, order, op, command, team);
        if (command.verifyDrawing !== undefined)
          await checkOrderDrawing(db, state, order, op, command, team, now);
      }
    }
  } else {
    if (!op) fail("Choose an operation from this work order.", 409);
    if (action === "claim" || action === "assign") {
      if (linkedLine(state, order, op))
        fail(409, "The operation is already linked to a purchase order.");
      if (operationStarted(op)) op.workStarted = true;
      changeAssignment(identity, op, command, op === current(order));
      delete op.workStatus;
    } else if (action === "advanceWorkOrder") {
      advanceReleasedWork(state, order, op, command, team, now);
    } else fail("Unknown work order action.");
  }
  order.updatedAt = now;
  const next = open(order) && current(order);
  return {
    workOrderId,
    next: identity.admin && next ? routedTo(next) + " · " + next.title : "",
  };
}
