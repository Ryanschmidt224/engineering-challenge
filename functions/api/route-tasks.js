import { inventoryAccess } from "./inventory-access.js";
import { canInventory } from "../../assets/inventory-access.js";
import { pausedRoute } from "./inventory-features.js";
import { taskHold } from "./work-holds.js";
import { resolveEntry } from "../../assets/manufacturing/workflow.js";
import {
  actionLabel,
  destination,
} from "../../assets/manufacturing/route-step.js";
import { hasDestination } from "../../assets/manufacturing/template-model.js";

const linkKey = (project, part, operation) =>
  [project, part, operation].join("/");

// A linked batch replaces the plan's manual task. A direct purchase replaces
// ordering/receiving only. After delivery a person can complete the operation.
export function managedOperations(state) {
  return routeLinks(state).managed;
}

export function routeLinks({ batches, orders }) {
  const active = new Set(),
    posted = new Set();
  function add(link) {
    if (link.opId) active.add(linkKey(link.projectId, link.itemId, link.opId));
  }
  for (const batch of batches)
    if (!batch.completedAt && batch.index < batch.steps.length) add(batch);
  for (const order of orders) {
    if (!order.routeOrder) continue;
    for (const line of order.lines) {
      if (line.batchId || !line.opId) continue;
      // A receipt remains posted if the rest of a multi-line PO is cancelled.
      if (line.quantity > 0 && line.received === line.quantity)
        posted.add(linkKey(line.projectId, line.itemId, line.opId));
      else if (order.status !== "cancelled" && line.received < line.quantity)
        add(line);
    }
  }
  return {
    managed: (project, part, operation) =>
      active.has(linkKey(project, part, operation)),
    received: (project, part, operation) =>
      posted.has(linkKey(project, part, operation)),
  };
}

export function assignment(directory, op) {
  const person = resolveEntry(directory.people, op.assigneeId, op.assignee);
  const vendor =
    op.source === "outside"
      ? resolveEntry(directory.vendors, op.vendorId, op.vendor)
      : null;
  // A manual outside step without a vendor can still record progress when
  // purchasing is paused. Existing vendor and PO links keep their checks.
  const missingVendor =
    op.source === "outside" &&
    (directory.features?.purchasing !== false || op.vendorId) &&
    (!op.vendor?.trim() || (op.vendorId && !vendor));
  const blocked = !person
    ? "Assign a person first."
    : person.archived
      ? "Restore or reassign this person."
      : missingVendor
        ? "Choose a vendor first."
        : vendor?.archived && !op.progress
          ? "Restore or change this vendor."
          : "";
  return { person, vendor, blocked };
}

function blockedReason(person, step) {
  if (!person || person.archived) return "Assign an active person.";
  if (hasDestination(step.kind) && !step.place) return "Choose a destination.";
  return "";
}

// The paperwork description can include a buyer's name. Task accounts
// see the status without learning who owns another step in the route.
function paperwork(label, admin) {
  if (admin) return label;
  if (label?.startsWith("PO with ")) return "PO created";
  if (label?.endsWith(" · Purchasing")) return "With purchasing";
  return label;
}

function currentLabel(batch, step) {
  if (batch.transit) return "In transit";
  if (step.kind === "ready") return "Awaiting vendor";
  return "Ready";
}

export function releasedAt(part, job) {
  if (!part || (job.partId && part.partId !== job.partId)) return false;
  return (
    part.placements.has(job.occurrenceId) ||
    (job.fromParts && job.partId && part.retired.has(job.occurrenceId ?? null))
  );
}

// Expose only the assigned step, never the template, other people's task
// descriptions, project attachments, financial data or a complete PO.
export function batchTasks({ batches, revision }, identity, activeParts) {
  const { directory, admin, personId } = identity;
  const access = inventoryAccess(identity);
  const purchasing = canInventory(access, "draftBatches");
  const machining = canInventory(access, "advanceBatch");
  const people = new Map(directory.people.map((p) => [p.id, p]));
  const tasks = [];
  for (const batch of batches) {
    if (batch.cancelledAt || pausedRoute(directory.features, batch)) continue;
    const part = activeParts.get(batch.projectId + "/" + batch.itemId);
    if (!releasedAt(part, batch)) continue;
    const partId = batch.partId || part.partId;
    const fromParts = !!(batch.fromParts || part.standalone);
    function adjacent(i) {
      const step = batch.steps[i];
      if (!step) return "";
      if (!admin) return "Step " + (i + 1);
      return (
        (people.get(step.ownerId)?.name || step.owner || "Unassigned") +
        " · " +
        step.label
      );
    }
    for (const [i, step] of batch.steps.entries()) {
      const person = people.get(step.ownerId);
      if (!admin && (!person || person.archived || person.id !== personId))
        continue;
      const done = i < batch.index,
        ready = i === batch.index;
      const buy = ready && step.kind === "buy";
      // Once a draft exists the buyer has a single placement task, with
      // one line per batch. Placement releases each linked batch.
      if (buy && batch.orderId) continue;
      const reason = ready
        ? batch.reviewHold || blockedReason(person, step)
        : "";
      const canAdvance = ready && !reason && !buy && machining;
      const canDraft = buy && !reason && !admin && purchasing;
      const opId = batch.id + "/" + step.id;
      const event = done && batch.events.findLast((e) => e.stepId === step.id);
      const task = {
        ...(ready && taskHold(batch, null, admin)),
        source: "batch",
        batchId: batch.id,
        opId,
        projectId: batch.projectId,
        projectName: fromParts ? "Parts" : part.name,
        projectNumber: fromParts ? "" : part.number,
        ...(fromParts && { fromParts }),
        ...(partId && { partId }),
        itemId: batch.itemId,
        occurrenceId: batch.occurrenceId,
        partNumber: batch.partNumber ?? part.partNumber,
        partName: batch.partName ?? part.partName,
        ...(batch.releaseId
          ? { releaseLevel: batch.releaseLevel }
          : { draftLevel: batch.draftLevel }),
        lot: batch.lot,
        title: step.label,
        position: i + 1,
        stepCount: batch.steps.length,
        quantity:
          batch.quantity +
          " " +
          (batch.quantity === 1 && batch.unit === "pcs" ? "pc" : batch.unit),
        assignee: person?.name || step.owner,
        assigneeId: person?.id || null,
        vendor: batch.vendor,
        orderNumber: batch.orderNumber,
        bucket: done ? "completed" : ready ? "ready" : "upcoming",
        label: done
          ? "Completed"
          : ready
            ? batch.reviewHold
              ? "Revision hold"
              : currentLabel(batch, step)
            : "Upcoming",
        blocked:
          batch.reviewHold && ready && !admin
            ? "Contact the owner about the revision hold."
            : reason && !admin
              ? "Ask the owner to update the batch."
              : reason,
        action: canAdvance ? "advanceBatch" : canDraft ? "draftBatches" : null,
        actionLabel: canAdvance
          ? actionLabel(batch)
          : canDraft
            ? "Create draft PO"
            : "",
        needsPO: buy && !reason && purchasing,
        ...(canDraft && { vendorId: batch.vendorId }),
        revision,
        notificationId:
          ready && !reason
            ? [opId, person.id, batch.transit ? "transit" : "ready"].join("/")
            : "",
        ...(event && {
          completedAt: event.at,
          events: [
            {
              at: event.at,
              stage: "completed",
              ...(admin && { by: event.actor }),
            },
          ],
        }),
        ...(ready && {
          instructions: step.note,
          location: batch.location,
          destination: destination(batch),
          paperwork: paperwork(batch.paperwork, admin),
          next: adjacent(i + 1),
        }),
        ...(!done && !ready && { waitingFor: adjacent(i - 1) }),
      };
      tasks.push(task);
    }
  }
  return tasks;
}
