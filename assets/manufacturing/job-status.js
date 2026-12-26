import { featureVisibility } from "../feature-visibility.js";
import { closed, materialReadiness } from "../work-order-stock.js";
import { resolveEntry, operationStatus } from "./workflow.js";
import { queued, routedTo } from "./departments.js";
import { linkedOrder } from "./route-po-model.js";

// Both entrances to a work order describe the same released operation.
// The directory shows why work is waiting, the editor shows the same status.
export function jobRow(job, state, features = featureVisibility()) {
  const op =
    job.operations.find((o) => o.progress?.stage !== "completed") ||
    job.operations.at(-1);
  const person = resolveEntry(state.team.people, op.assigneeId, op.assignee);
  const row = {
    job,
    op,
    person,
    assignee: person?.name || op.assignee || routedTo(op),
    stockPaused:
      !features.inventory && !!(job.stockId || job.materials?.length),
  };
  if (closed(job))
    return {
      ...row,
      closed: true,
      status: job.scrappedAt
        ? "Scrapped"
        : job.cancelledAt
          ? "Cancelled"
          : "Completed",
    };
  const wait = (status, reason) => ({
    ...row,
    group: "Waiting",
    status,
    reason,
  });
  const ready = (status) => ({ ...row, group: "Ready", status });
  const decision = job.revisionHold?.decision;
  if (op.reviewHold || job.reviewHold)
    return wait(
      decision === "stop"
        ? "Stopped"
        : decision === "rework"
          ? "Rework"
          : job.revisionHold?.blocked
            ? "Decision required"
            : "Revision hold",
      op.reviewHold || job.reviewHold,
    );
  if (row.stockPaused)
    return wait(
      "Paused",
      "Enable Inventory to continue this stock-linked work order.",
    );
  const material = materialReadiness(job);
  if (material.shortage)
    return wait(
      "Needs material",
      "Reserve the remaining material on this order.",
    );
  if (material.issue)
    return wait(
      "Issue material",
      "Issue the reserved components in Materials first.",
    );
  if (op.source === "outside") {
    const po = linkedOrder(state.orders, { ...job, opId: op.id });
    const line = po?.lines.find((l) => l.opId === op.id);
    if (
      (line && line.received < line.quantity) ||
      (features.purchasing && op.progress?.stage === "ordered")
    ) {
      if (!features.purchasing)
        return wait("Paused", "Enable Purchasing to finish this linked order.");
      return wait(
        po?.status === "draft"
          ? "Draft purchase order"
          : line?.received
            ? "Partially received"
            : "Awaiting receipt",
        "Complete the outside order and record the receipt.",
      );
    }
    const vendor = resolveEntry(state.team.vendors, op.vendorId, op.vendor);
    if (
      features.purchasing &&
      !op.progress &&
      (!op.vendor?.trim() || (op.vendorId && !vendor) || vendor?.archived)
    )
      return wait("Needs vendor", "Assign an active vendor to this operation.");
  }
  if (features.team && queued(op)) return ready("In queue");
  if (features.team && (!person || person.archived))
    return wait(
      "Needs assignment",
      "Assign this operation to a person or department.",
    );
  const phase = operationStatus(job.operations, op);
  return ready(
    phase.label === "Ready" && (op.minutes > 0 || op !== job.operations[0])
      ? "In progress"
      : phase.label,
  );
}

export function orderStatus(state, order) {
  return jobRow(order, state).status;
}
