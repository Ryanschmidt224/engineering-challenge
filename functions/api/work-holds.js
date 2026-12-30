import { canProduce, requireAccess } from "./inventory-access.js";
import { productionOperation } from "./operation-instructions.js";
import { statement, uuid } from "./project-state.js";
import { validateRouteSources } from "./route-batches.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}

const open = (job) => !job.completedAt && !job.cancelledAt;
const pending = (op) => op.progress?.stage !== "completed";
const reviewMessage =
  "Approve the instructions for this operation before proceeding.";
const decisionMessage =
  "A newer part revision requires a decision on this job.";

// Work started deliberately on an earlier project pin is already aware of
// the releases in existence at admission. Older ledger rows predate that
// marker, so compare their creation times as well as their issued levels.
function newer(job, release) {
  if (job.admissionLevel != null) return release.level > job.admissionLevel;
  return (
    release.level > (job.releaseLevel || 0) &&
    release.createdAt >= job.createdAt
  );
}

function disposition(job, releases) {
  const later = releases.filter((row) => newer(job, row));
  if (!later.length) return null;
  const latest = later.at(-1);
  const recorded = job.revisionDecisions || [];
  const last = recorded.at(-1);
  const decision =
    last?.releaseId === latest.releaseId ? last.decision : "pending";
  const accepted = recorded.findLast((entry) => entry.decision === "continue");
  const outstanding = later.filter((row) => row.level > (accepted?.level || 0));
  // An explicit stop/rework stays in force across releases. A flagged later
  // operation can wait while an earlier unaffected operation proceeds. Missing
  // targets and already-cut features require a decision before any more work.
  const affected = new Set();
  let wholeJob = !job.operations || ["stop", "rework"].includes(last?.decision);
  for (const release of outstanding) {
    if (!release.flags.length) wholeJob = true;
    for (const { opId } of release.flags) {
      const op = job.operations?.find((row) => row.sourceOpId === opId);
      if (!op || !pending(op)) wholeJob = true;
      else affected.add(op.id);
    }
  }
  const summary = ({ releaseId, level, whatChanged, whyChanged }) => ({
    releaseId,
    level,
    whatChanged,
    whyChanged,
  });
  return {
    ...summary(latest),
    changes: outstanding.map(summary),
    decision,
    note: decision === "pending" ? "" : last.note,
    blocked: decision !== "continue",
    affectedIds: wholeJob ? null : [...affected],
  };
}

// A single query pair handles all visible jobs, including pins from other
// projects. Read only release metadata and original approvals. Subsequent
// instruction revisions cannot silently replace the copy on an existing job.
export async function decorateWork(db, ownerId, state, revisions) {
  const active = [...state.workOrders, ...state.batches].filter(open);
  if (!active.length) return;
  const levels = new Map();
  const requested = new Set();
  for (const job of active) {
    if (!job.partId) continue;
    const previous = levels.get(job.partId) ?? Infinity;
    levels.set(
      job.partId,
      Math.min(previous, job.admissionLevel ?? job.releaseLevel ?? 0),
    );
    if (job.releaseId && job.operations) requested.add(job.releaseId);
  }
  if (!levels.size) {
    if (revisions) fail("Review the original part before proceeding.");
    return;
  }
  const refs = JSON.stringify(Object.fromEntries(levels));
  const [issues, reviews] = await db.batch([
    statement(
      db,
      `SELECT c.part_id, p.id AS projectId, p.revision, e.id AS releaseId,
       e.created_at AS createdAt, json_extract(e.payload,'$.level') AS level,
       json_extract(e.payload,'$.whatChanged') AS whatChanged,
       json_extract(e.payload,'$.whyChanged') AS whyChanged,
       json_extract(e.payload,'$.flags') AS flags
       FROM json_each(?) j JOIN engine_company_parts c ON c.part_id=j.key
       JOIN engine_projects p ON p.id=c.storage_id AND p.owner_id=?
       LEFT JOIN engine_events e ON e.project_id=c.storage_id AND e.item_id=c.item_id
         AND e.type='part_released' AND json_extract(e.payload,'$.level')>j.value
       ORDER BY level`,
      refs,
      ownerId,
    ),
    statement(
      db,
      `SELECT c.part_id, e.payload FROM json_each(?) j
       JOIN engine_company_parts c ON c.part_id=j.key
       JOIN engine_projects p ON p.id=c.storage_id AND p.owner_id=?
       JOIN engine_events e ON e.project_id=c.storage_id AND e.item_id=c.item_id
       WHERE e.type='operation_approved'
         AND json_extract(e.payload,'$.releaseId') IN (SELECT value FROM json_each(?))`,
      refs,
      ownerId,
      JSON.stringify([...requested]),
    ),
  ]);
  const history = new Map(),
    approvals = new Map();
  for (const {
    part_id,
    projectId,
    revision,
    flags,
    ...row
  } of issues.results) {
    if (revisions) {
      if (revisions.has(projectId) && revisions.get(projectId) !== revision)
        fail("The released design changed. Refresh and review this job.");
      revisions.set(projectId, revision);
    }
    if (!history.has(part_id)) history.set(part_id, []);
    if (row.releaseId)
      history.get(part_id).push({ ...row, flags: JSON.parse(flags || "[]") });
  }
  for (const { part_id, payload } of reviews.results) {
    const approval = JSON.parse(payload);
    approvals.set(
      [part_id, approval.releaseId, approval.opId].join("/"),
      approval,
    );
  }
  const holds = new Map();
  for (const job of active) {
    const releases = history.get(job.partId);
    if (!releases) {
      if (revisions) fail("Review the original part before proceeding.");
      continue;
    }
    const hold = disposition(job, releases);
    if (hold) job.revisionHold = hold;
    if (!job.operations) {
      if (hold?.blocked) {
        job.reviewHold = decisionMessage;
        holds.set(job.id, decisionMessage);
      }
      continue;
    }
    for (const op of job.operations) {
      if (!pending(op)) continue;
      if (job.releaseId) {
        const approved = approvals.get(
          [job.partId, job.releaseId, op.sourceOpId].join("/"),
        );
        if (!approved) op.reviewHold = reviewMessage;
        else if (op.awaitingApproval) {
          Object.assign(op, productionOperation(op, approved));
          delete op.awaitingApproval;
        }
      }
      if (
        hold?.blocked &&
        (!hold.affectedIds || hold.affectedIds.includes(op.id))
      )
        op.reviewHold = decisionMessage;
      if (op.reviewHold) holds.set(job.id + "/" + op.id, op.reviewHold);
    }
  }
  for (const order of state.orders || []) {
    if (
      !order.routeOrder ||
      !["draft", "ordered", "partial"].includes(order.status)
    )
      continue;
    for (const line of order.lines) {
      const reason = holds.get(
        line.batchId || line.workOrderId + "/" + line.opId,
      );
      if (reason && line.received < line.quantity) line.reviewHold = reason;
    }
  }
}

export function taskHold(job, operation, admin) {
  if (!(operation || job)?.reviewHold) return {};
  return {
    revisionBlocked: true,
    ...(admin && {
      releaseId: job.releaseId,
      sourceOpId: operation?.sourceOpId,
      dispositionRequired:
        !!job.revisionHold?.blocked &&
        (!operation ||
          !job.revisionHold.affectedIds ||
          job.revisionHold.affectedIds.includes(operation.id)),
    }),
  };
}

export async function decideWork(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
) {
  requireAccess(canProduce(identity, false) || canProduce(identity, true));
  const { workOrderId, batchId, releaseId, decision, note } = command;
  if (
    !!workOrderId === !!batchId ||
    !uuid(workOrderId || batchId) ||
    !uuid(releaseId)
  )
    fail("Choose one active job and a new part revision.", 400);
  if (
    !["continue", "stop", "rework", "scrap"].includes(decision) ||
    typeof note !== "string" ||
    !note.trim() ||
    note.includes("\0") ||
    note.length > 2000
  )
    fail("Choose a decision and give a reason of up to 2,000 characters.", 400);
  const job = (workOrderId ? state.workOrders : state.batches).find(
    (row) => row.id === (workOrderId || batchId),
  );
  if (!job || !open(job)) fail("This job is closed or unavailable.");
  await validateRouteSources(db, identity.ownerId, [job], revisions);
  const copy = structuredClone(job);
  await decorateWork(
    db,
    identity.ownerId,
    { workOrders: [copy], batches: [] },
    revisions,
  );
  const hold = copy.revisionHold;
  if (hold?.releaseId !== releaseId)
    fail("The part revision changed. Refresh and review this job.");
  if (decision === "scrap") {
    if (
      state.orders.some(
        (po) =>
          ["draft", "ordered", "partial"].includes(po.status) &&
          po.lines.some(
            (line) =>
              (workOrderId
                ? line.workOrderId === job.id
                : line.batchId === job.id) && line.received < line.quantity,
          ),
      )
    )
      fail(
        "Resolve outstanding purchase order lines before scrapping this job.",
      );
    if (batchId && (job.stockId || job.transit))
      fail("Resolve stock and in-transit work before scrapping this batch.");
    job.scrappedAt = job.cancelledAt = now;
    job.cancelledBy = team.actorName;
    if (batchId) job.completedAt = now;
    else job.good = 0;
  }
  (job.revisionDecisions ??= []).push({
    releaseId,
    level: hold.level,
    decision,
    note: note.trim(),
    at: now,
    by: team.actorName,
    actorId: identity.userId || identity.ownerId,
  });
  job.updatedAt = now;
  return workOrderId ? { workOrderId } : { batchId };
}

// Validate the pre-transition job, after ordinary account and task permissions
// have succeeded, before either the movement or route can enter the ledger.
// The returned project versions join the existing inventory admission fence.
export async function guardWork(
  db,
  identity,
  state,
  command,
  result,
  snapshot,
  revisions,
) {
  const { action } = command;
  if (
    action === "cancelWorkOrder" &&
    command.plannedOrderId &&
    !command.workOrderId
  )
    return;
  const issuing = action === "workMaterial" && command.kind === "consume";
  const reopening = action === "editWorkOrder" && command.reopen === true;
  let targets;
  if (
    issuing ||
    reopening ||
    ["advanceWorkOrder", "claim", "cancelWorkOrder"].includes(action)
  )
    targets = [command];
  else if (action === "advanceBatch")
    targets = command.batchIds.map((batchId) => ({ batchId }));
  else if (
    ["draftBatches", "saveRouteOrder", "place", "receive"].includes(action)
  ) {
    const order = state.orders.find((row) => row.id === result.orderId);
    if (!order?.routeOrder) return;
    const changed =
      action === "receive"
        ? new Set(order.receipts.at(-1).lines.map((line) => line.lineId))
        : null;
    targets = order.lines.filter(
      (line) =>
        (line.workOrderId || line.batchId) &&
        (!changed || changed.has(line.id)),
    );
  }
  if (!targets?.length) return;
  const jobs = new Map();
  for (const { workOrderId, batchId } of targets) {
    const id = workOrderId || batchId;
    const before = snapshot.get((workOrderId ? "workOrders" : "batches") + id);
    if (!before) fail("Refresh and review the current job.");
    jobs.set(id, JSON.parse(before));
  }
  if (issuing)
    await validateRouteSources(
      db,
      identity.ownerId,
      [...jobs.values()],
      revisions,
    );
  await decorateWork(
    db,
    identity.ownerId,
    { workOrders: [...jobs.values()], batches: [] },
    revisions,
  );
  for (const { workOrderId, batchId, opId } of targets) {
    const job = jobs.get(workOrderId || batchId);
    if (action === "cancelWorkOrder" || reopening) {
      if (job.revisionHold?.blocked) fail(decisionMessage);
      continue;
    }
    // Material leaves stock against the current step. A caller cannot
    // substitute a later, approved step to sidestep a production hold.
    const step = workOrderId
      ? job.operations.find(issuing ? pending : (op) => op.id === opId)
      : job;
    if (!step || !open(job)) fail("Refresh and review the current job.");
    if (step.reviewHold)
      fail(
        identity.admin
          ? step.reviewHold
          : "Contact the owner about the revision hold.",
      );
    if (!workOrderId) continue;
    const actual = state.workOrders
      .find((row) => row.id === workOrderId)
      .operations.find((op) => op.id === step.id);
    if (actual.awaitingApproval && !step.awaitingApproval) {
      // Freeze the first approval in the job, retaining any handoff just made.
      actual.details = step.details;
      actual.instructionLevel = step.instructionLevel;
      if (step.toolingLevel) actual.toolingLevel = step.toolingLevel;
      delete actual.awaitingApproval;
    }
  }
}
