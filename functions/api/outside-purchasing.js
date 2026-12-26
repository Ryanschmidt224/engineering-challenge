// Only a change to the current operation of an actual work order can request
// a PO. Saving a setup or reading the shop queue must never buy anything.
import { newLine } from "../../assets/manufacturing/route-po-model.js";
import { assignment } from "./route-tasks.js";
import { decorateWork } from "./work-holds.js";
import { routeCandidates, saveRouteOrder } from "./route-orders.js";

const current = (job) =>
  job.operations.find((op) => op.progress?.stage !== "completed");

function ready(job, team) {
  if (job.completedAt || job.cancelledAt || job.scrappedAt) return;
  const op = current(job);
  if (op?.source !== "outside" || op.progress || op.reviewHold) return;
  const { person, vendor, blocked } = assignment(team, op);
  if (!person || !vendor || blocked) return;
  // An automatic order's issue button lives on the operator's task. Linking
  // a PO too soon would hide that task and strand the material reservation.
  if (
    job.materials?.some(
      (line) =>
        Math.round(
          (line.required -
            line.consumed -
            (job.autoRelease || job.plannedMaterial ? 0 : line.reserved)) *
            10000,
        ) > 0,
    )
  )
    return;
  return op;
}

function releaseKey(part) {
  return [
    part.projectId,
    part.itemId,
    part.releaseId || "",
    !!part.fromParts,
    part.opTitle,
  ].join("/");
}

// Group repeat lots only while the draft is still untouched. A buyer who
// has edited, split or cancelled a draft owns that decision permanently.
function compatible(order, part, available) {
  return (
    order.autoOutside &&
    order.status === "draft" &&
    order.vendorId === part.vendorId &&
    order.buyerId === part.buyerId &&
    order.lines.length < 40 &&
    order.lines.every((line) => {
      const source = available.get(line.opId);
      return (
        source?.orderId === order.id &&
        source.buyerId === part.buyerId &&
        source.vendorId === part.vendorId &&
        !source.upcoming &&
        releaseKey(source) === releaseKey(part) &&
        source.specState?.revision === line.specState?.revision
      );
    })
  );
}

export async function draftOutsideOrders(
  db,
  identity,
  state,
  command,
  result,
  now,
  revisions,
  snapshot,
  features,
) {
  const ids = new Set([
    result.workOrderId,
    ...(result.releasedWorkOrderIds || []),
  ]);
  const approval = result.outsideApproval;
  delete result.outsideApproval;
  if (!result.workOrderId && !result.releasedWorkOrderIds?.length && !approval)
    return;
  const team = identity.directory;
  const pending = new Set(),
    projects = new Set();
  for (const job of state.workOrders) {
    const op = ready(job, team);
    if (!op) continue;
    const approved =
      approval &&
      job.releaseId === approval.releaseId &&
      op.awaitingApproval &&
      op.sourceOpId === approval.opId;
    if (!approved && !ids.has(job.id)) continue;
    const old = snapshot.get("workOrders" + job.id);
    const continuing =
      command.action === "decideWork" && command.decision === "continue";
    if (
      old &&
      !approved &&
      !continuing &&
      ready(JSON.parse(old), team)?.id === op.id
    )
      continue;
    if (
      state.orders.some((order) =>
        order.lines.some(
          (line) => line.workOrderId === job.id && line.opId === op.id,
        ),
      )
    )
      continue;
    pending.add(op.id);
    projects.add(job.projectId);
  }
  if (!pending.size) return;
  // Apply holds to a copy so that transient review flags never enter the
  // inventory ledger. Fence both the frozen revision and project on commit.
  const include = new Set(
    state.orders
      .filter(
        (po) =>
          po.autoOutside &&
          po.status === "draft" &&
          projects.has(po.lines[0].projectId),
      )
      .flatMap((po) => po.lines.map((line) => line.workOrderId)),
  );
  const workOrders = state.workOrders
    .filter((job) => include.has(job.id) || pending.has(current(job)?.id))
    .map((job) => structuredClone(job));
  await decorateWork(
    db,
    identity.ownerId,
    { workOrders, batches: [] },
    revisions,
  );
  const view = { ...state, workOrders };
  const changed = new Set();
  for (const projectId of projects) {
    const { candidates } = await routeCandidates(db, identity, view, projectId);
    const available = new Map(
      candidates
        .filter((c) => c.workOrderId && !c.upcoming)
        .map((c) => [
          c.opId,
          features?.team === false ? { ...c, buyerId: team.ownerPersonId } : c,
        ]),
    );
    const groups = [];
    for (const part of available.values()) {
      if (!pending.has(part.opId) || !part.buyerId || part.orderId) continue;
      let order = groups.find(
        (row) =>
          row.lines.length < 40 &&
          row.vendorId === part.vendorId &&
          row.buyerId === part.buyerId &&
          row.key === releaseKey(part),
      );
      if (!order) {
        const existing = state.orders.find(
          (row) =>
            !groups.some((g) => g.id === row.id) &&
            compatible(row, part, available),
        );
        order = {
          id: existing?.id,
          buyerId: part.buyerId,
          vendorId: part.vendorId,
          key: releaseKey(part),
          lines: [...(existing?.lines || [])],
        };
        groups.push(order);
      }
      order.lines.push(newLine(part));
    }
    for (const order of groups) {
      const { orderId } = await saveRouteOrder(
        db,
        identity,
        view,
        { action: "saveRouteOrder", order },
        team,
        now,
        revisions,
      );
      state.orders.find((o) => o.id === orderId).autoOutside = true;
      changed.add(orderId);
    }
  }
  state.nextNumber = view.nextNumber;
  if (changed.size) (result.draftOrderIds ??= []).push(...changed);
}
