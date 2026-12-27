// The inventory admission receipt owns both ledgers for linked writes. If any
// project changed, that receipt must not be created. A late per-row revision
// check could otherwise leave a PO and its manufacturing operation out of sync.
import { normalizeManufacturing } from "../../assets/manufacturing/model.js";
import {
  operationStatus,
  resolveEntry,
} from "../../assets/manufacturing/workflow.js";
import { PROJECT_ENGINE_SCHEMA_VERSION } from "./project-engine-migrations.js";
import { rows, statement } from "./project-state.js";
import { validateRouteSources } from "./route-batches.js";

const conflict = () => {
  throw Object.assign(
    Error(
      "The linked manufacturing operation changed. Refresh the project and try again.",
    ),
    { status: 409 },
  );
};
const opKey = (r) => [r.projectId, r.itemId, r.opId].join("/");
const direct = (line) => !line.batchId && line.opId;
const prior = (snapshot, kind, row) =>
  JSON.parse(snapshot.get(kind + row.id) || "null");

// A new link also invalidates older project editors and pending legacy task
// actions, even though no stage changes until the order or batch is processed.
function transitions(state, command, snapshot) {
  const changes = [];
  if (
    command.action === "saveRouteOrder" ||
    (command.action === "rfq" && command.task === "convert")
  ) {
    for (const order of state.orders) {
      if (!order.routeOrder || order.status !== "draft") continue;
      const old = prior(snapshot, "orders", order);
      const oldIds = new Set(old?.lines.filter(direct).map(opKey));
      const lines = order.lines.filter(direct);
      for (const ref of lines)
        if (!oldIds.has(opKey(ref))) changes.push({ ref, kind: "hold", order });
    }
  }
  if (["place", "receive", "cancel"].includes(command.action)) {
    const order = state.orders.find((o) => o.id === command.orderId);
    if (order?.routeOrder) {
      const old = prior(snapshot, "orders", order);
      for (const ref of order.lines.filter(direct)) {
        if (command.action === "place")
          changes.push({ ref, kind: "order", order });
        if (
          command.action === "cancel" &&
          old?.status !== "draft" &&
          ref.received < ref.quantity
        )
          changes.push({ ref, kind: "cancel", order });
        if (
          command.action === "receive" &&
          ref.received === ref.quantity &&
          old?.lines.some((l) => l.id === ref.id && l.received < l.quantity)
        )
          changes.push({ ref, kind: "receive", order });
      }
    }
  }
  if (["startBatch", "advanceBatch"].includes(command.action)) {
    for (const ref of state.batches) {
      if (!ref.opId) continue;
      const existed = snapshot.has("batches" + ref.id);
      if (command.action === "startBatch" && !existed)
        changes.push({ ref, kind: "start" });
      if (
        ref.completedAt &&
        command.batchIds?.includes(ref.id) &&
        existed &&
        !prior(snapshot, "batches", ref).completedAt
      )
        changes.push({
          ref,
          kind: "complete",
          order: state.orders.find((o) => o.id === ref.orderId),
        });
    }
  }
  return changes;
}

function syncOperation(plan, change, identity, now) {
  const { ref, kind, order } = change;
  const op = plan?.operations?.find((o) => o.id === ref.opId);
  if (!op?.title || (ref.opTitle && op.title !== ref.opTitle)) conflict();
  const status = operationStatus(plan.operations, op);
  const batch = kind === "complete" || kind === "start";
  if (batch && status.bucket === "completed") return false; // repeat lot
  // A future operation may reserve a draft, but no work or stock moves
  // until the operation becomes current.
  if (
    kind === "hold" &&
    status.bucket === "upcoming" &&
    op.source === "outside" &&
    !op.progress
  )
    return false;
  if (status.bucket !== "ready") conflict();
  if (batch) {
    if (op.progress) conflict();
    if (kind === "start") return false;
  } else {
    if (op.source !== "outside") conflict();
    const expected =
      kind === "cancel" || kind === "receive" ? "receive" : "order";
    if (status.action !== expected) conflict();
    if (kind === "hold") return false;
    if (kind === "cancel") {
      delete op.progress;
      return true;
    }
  }
  const people = identity.directory.people;
  const actor = people.find((p) => p.id === identity.personId)?.name || "Owner";
  const events = op.progress?.events || [];
  if (kind === "order") {
    // An approved supplier change applies to this released job only.
    // Later lots still use the preferred supplier from the part setup.
    if (order.rfqId && ref.workOrderId) {
      op.vendorId = order.vendorId;
      op.vendor = order.vendor;
    }
    const buyer = resolveEntry(people, op.assigneeId, op.assignee);
    if (buyer && !buyer.archived) op.assigneeId = buyer.id;
    else {
      op.assigneeId = order.buyerId;
      op.assignee = order.buyer;
    }
    events.push({ stage: "ordered", at: now, by: actor });
  } else if (kind === "receive") {
    events.push({ stage: "received", at: now, by: actor });
  } else {
    // Outside operations have a fixed three-event history in the project.
    // Source milestones from this batch's own line, not a later delivery of
    // another part on the same order. A manual route has no PO transaction.
    if (op.source === "outside") {
      const receipt = order?.receipts.findLast((r) =>
        r.lines.some((l) => l.lineId === ref.lineId),
      );
      events.push(
        {
          stage: "ordered",
          at: order?.orderedAt || ref.createdAt,
          by: order?.buyer || ref.events[0]?.actor || actor,
        },
        { stage: "received", at: receipt?.at || now, by: receipt?.by || actor },
      );
    }
    events.push({ stage: "completed", at: now, by: actor });
  }
  op.progress = { stage: events.at(-1).stage, events };
  return true;
}

export async function routeSync(
  db,
  identity,
  state,
  command,
  now,
  gate,
  gateValues,
  snapshot,
  validated = new Map(),
) {
  const writes = [],
    revisions = {};
  if (command.action === "place") {
    const order = state.orders.find((o) => o.id === command.orderId);
    if (order?.routeOrder) {
      const sources = order.lines.map((line) => {
        if (!line.batchId) return line;
        const batch = state.batches.find((b) => b.id === line.batchId);
        if (!batch) conflict();
        return batch;
      });
      await validateRouteSources(db, identity.ownerId, sources, validated);
    }
  }
  // The inventory gate covers both the purchase order and each job.
  // Never advance the shared setup or bump a project editor's revision for
  // a change that belongs exclusively to a released work order.
  const changes = [];
  const jobSources = [];
  for (const change of transitions(state, command, snapshot)) {
    const { ref, kind } = change;
    if (!ref.workOrderId) {
      changes.push(change);
      continue;
    }
    const job = state.workOrders?.find((w) => w.id === ref.workOrderId);
    if (
      !job ||
      job.projectId !== ref.projectId ||
      job.itemId !== ref.itemId ||
      job.occurrenceId !== ref.occurrenceId ||
      job.unit !== ref.unit ||
      job.cancelledAt ||
      job.completedAt ||
      ref.stockId
    )
      conflict();
    if (kind !== "cancel" && kind !== "order") jobSources.push(job);
    if (syncOperation(job, change, identity, now)) job.updatedAt = now;
  }
  if (jobSources.length)
    await validateRouteSources(db, identity.ownerId, jobSources, validated);
  // A stale client must never post inventory and advance the job with one
  // click. A receipt makes Complete available through the normal task API.
  if (command.completeOperation === true)
    throw Object.assign(
      Error(
        "Reload Manufacturing. Record the receipt before completing the operation.",
      ),
      { status: 409 },
    );
  if (!changes.length && !validated.size)
    return { writes, revisions, guard: "1", values: [] };
  const refs = changes.map(({ ref }) => ({
    projectId: ref.projectId,
    itemId: ref.itemId,
  }));
  const affected = refs.length
    ? await rows(
        db,
        `SELECT p.id AS project_id,p.revision,i.id AS item_id,
    json_extract(i.fields,'$.manufacturing') AS plan
    FROM json_each(?) r
    JOIN engine_projects p ON p.id=json_extract(r.value,'$.projectId')
    JOIN engine_items i ON i.project_id=p.id AND i.id=json_extract(r.value,'$.itemId')
    WHERE p.owner_id=? AND p.restore_job_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`,
        JSON.stringify(refs),
        identity.ownerId,
      )
    : [];
  const plans = new Map();
  for (const row of affected) {
    const { project_id: id, item_id: itemId, revision } = row;
    if (validated.has(id) && validated.get(id) !== revision) conflict();
    validated.set(id, revision);
    revisions[id] ??= { previous: revision, revision: crypto.randomUUID() };
    plans.set(id + "/" + itemId, {
      id,
      itemId,
      plan: JSON.parse(row.plan),
      dirty: false,
    });
  }
  for (const change of changes) {
    const { projectId, itemId } = change.ref;
    const item = plans.get(projectId + "/" + itemId);
    // Permit the owner to release orders whose project has since been erased.
    if (!item && change.kind === "cancel") continue;
    if (!item) conflict();
    if (syncOperation(item.plan, change, identity, now)) item.dirty = true;
  }
  // Source validation also protects template-only starts and retained draft
  // lines. These should not invalidate project editors when no lock changes.
  const guard = `(SELECT MAX(version) FROM project_engine_migrations)=?
    AND (SELECT COUNT(*) FROM json_each(?) j JOIN engine_projects p ON p.id=j.key
      WHERE p.owner_id=? AND p.revision=j.value AND p.restore_job_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id))=?`;
  const values = [
    PROJECT_ENGINE_SCHEMA_VERSION,
    JSON.stringify(Object.fromEntries(validated)),
    identity.ownerId,
    validated.size,
  ];
  if (!Object.keys(revisions).length)
    return { writes, revisions, guard, values };
  writes.push(
    statement(
      db,
      `UPDATE engine_projects SET revision=json_extract(j.value,'$.revision')
     FROM json_each(?) j WHERE engine_projects.id=j.key AND owner_id=? AND ${gate}`,
      JSON.stringify(revisions),
      identity.ownerId,
      ...gateValues,
    ),
  );
  for (const { id, itemId, plan, dirty } of plans.values()) {
    if (!dirty) continue;
    try {
      normalizeManufacturing(plan);
    } catch {
      throw Object.assign(
        Error(
          "Review the size and details of this manufacturing plan before updating its history.",
        ),
        { status: 409 },
      );
    }
    writes.push(
      statement(
        db,
        `UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json(?))
      WHERE project_id=? AND id=? AND ${gate}`,
        JSON.stringify(plan),
        id,
        itemId,
        ...gateValues,
      ),
    );
  }
  return { writes, revisions, guard, values };
}
