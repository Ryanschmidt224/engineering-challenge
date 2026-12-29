import { checkDrawings, releaseDrawings } from "./supplier-drawings.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { canonicalJSON, sha256 } from "./project-command.js";
import { rows, uuid } from "./project-state.js";
import { applyInventory } from "./inventory-model.js";
import { routeCandidates, saveRouteOrder } from "./route-orders.js";
import { reject } from "./vendor-store.js";

// Pricing can start on an engineering setup, even before the job exists.
// A PO, on the other hand, must target a real, orderable operation.
export async function outsideSteps(db, identity, state, options = {}) {
  const available = [];
  const { projectId = "", itemId = "" } = options;
  if (!(await projectEngineSchemaReady(db))) return available;
  // A released job retains its own operation copy, even when the current
  // setup no longer contains an outside step.
  const jobs = state.workOrders.filter(
    (job) =>
      !job.completedAt &&
      !job.scrappedAt &&
      !job.cancelledAt &&
      job.operations.some((op) => op.source === "outside"),
  );
  const items = await rows(
    db,
    `SELECT i.id AS itemId, i.project_id AS projectId,
     p.revision AS projectRevision,i.revision_level AS level,i.part_number AS partNumber,i.name AS partName,
     json_extract(i.fields,'$.manufacturing.operations') AS ops,
     json_extract(i.fields,'$.manufacturing.quantity') AS quantity
   FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
   WHERE p.owner_id=? AND i.kind='part' AND p.restore_job_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
   AND (?='' OR i.project_id=?) AND (?='' OR i.id=?)
   AND (i.id IN (SELECT value FROM json_each(?)) OR
       EXISTS(SELECT 1 FROM json_each(i.fields,'$.manufacturing.operations') o WHERE json_extract(o.value,'$.source')='outside'))
   ORDER BY i.part_number,i.name`,
    identity.ownerId,
    projectId,
    projectId,
    itemId,
    itemId,
    JSON.stringify([...new Set(jobs.map((job) => job.itemId))]),
  );
  const open = new Map();
  for (const order of state.orders) {
    if (
      !order.routeOrder ||
      !["draft", "ordered", "partial"].includes(order.status)
    )
      continue;
    for (const line of order.lines) open.set(line.opId, order.id);
  }
  function add(item, job, op) {
    if (op.source !== "outside" || op.progress || op.reviewHold) return;
    available.push({
      projectId: item.projectId,
      itemId: item.itemId,
      partNumber: job?.partNumber || item.partNumber,
      partName: job?.partName || item.partName,
      opId: op.id,
      sourceOpId: op.sourceOpId || op.id,
      opTitle: op.title,
      workOrderId: job?.id || "",
      lot: job?.number || "",
      unit: job?.unit || "pcs",
      quantity: job?.quantity || item.quantity || 1,
      vendorId: op.vendorId || "",
      buyerId: op.assigneeId || "",
      orderId: open.get(op.id) || "",
      revision: revisionLetter(job?.releaseLevel || item.level),
      ...(options.private && {
        projectRevision: item.projectRevision,
        detail: op,
        releaseId: job?.releaseId || "",
      }),
    });
  }
  const index = new Map(items.map((i) => [i.projectId + "/" + i.itemId, i]));
  for (const job of jobs) {
    const item = index.get(job.projectId + "/" + job.itemId);
    if (item) for (const op of job.operations) add(item, job, op);
  }
  for (const item of items)
    for (const op of JSON.parse(item.ops || "[]")) add(item, null, op);
  return available;
}

export async function sourceFor(db, identity, state, input, revisions) {
  if (input.scope === "finished") {
    const item = state.items.find((i) => i.id === input.stockId && !i.archived);
    if (!item)
      reject(
        400,
        "Choose an active inventory item for a finished-part purchase.",
      );
    return {
      scope: "finished",
      stockId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      projectId: item.projectId || "",
      itemId: item.itemId || "",
      operation: "",
      workOrderId: "",
      opId: "",
    };
  }
  if (
    input.scope !== "operation" ||
    !uuid(input.projectId) ||
    !uuid(input.itemId) ||
    !uuid(input.opId)
  )
    reject(400, "Choose a finished part or an outside operation.");
  const choices = await outsideSteps(db, identity, state, {
    projectId: input.projectId,
    itemId: input.itemId,
    private: true,
  });
  const op = choices.find(
    (i) => i.opId === input.opId && i.workOrderId === (input.workOrderId || ""),
  );
  if (!op)
    reject(
      409,
      "The outside operation changed or is unavailable. Refresh the list.",
    );
  if (
    revisions.has(op.projectId) &&
    revisions.get(op.projectId) !== op.projectRevision
  )
    reject(409, "The part changed. Review the operation.");
  revisions.set(op.projectId, op.projectRevision);
  return {
    scope: "operation",
    projectId: op.projectId,
    itemId: op.itemId,
    sku: op.partNumber,
    name: op.partName,
    unit: op.unit,
    opId: op.opId,
    workOrderId: op.workOrderId,
    operation: op.opTitle,
    stockId: "",
    sourceRevision: op.revision,
    // Preserve the quoted scope without copying private setup notes to a vendor.
    sourceStamp: await sha256(
      canonicalJSON([op.detail, op.releaseId, op.revision]),
    ),
  };
}

async function chooseService(db, identity, state, q, command, revisions) {
  const { projectId, itemId } = q;
  const { candidates, projectRevision } = await routeCandidates(
    db,
    identity,
    state,
    projectId,
    true,
  );
  if (revisions.get(projectId) !== projectRevision)
    reject(409, "The part changed. Review the operation.");
  const matching = candidates.filter((c) => {
    if (
      c.batchId ||
      c.itemId !== itemId ||
      c.unit !== q.unit ||
      c.opTitle !== q.operation
    )
      return false;
    if (q.workOrderId)
      return c.workOrderId === q.workOrderId && c.opId === q.opId;
    if (!c.workOrderId) return c.opId === q.opId && !command.workOrderId;
    if (command.workOrderId && c.workOrderId !== command.workOrderId)
      return false;
    const job = state.workOrders.find((w) => w.id === c.workOrderId);
    const op = job?.operations.find((o) => o.id === c.opId);
    return (
      op?.sourceOpId === q.opId &&
      c.quantity === q.quantity &&
      (!c.releaseId || revisionLetter(c.releaseLevel) === q.sourceRevision)
    );
  });
  if (matching.length !== 1)
    reject(
      409,
      "Select one released work order matching this outside operation, revision and quantity.",
    );
  const op = matching[0];
  if (op.workOrderId && q.quantity !== op.quantity)
    reject(
      409,
      "Quote the entire work order quantity before ordering an outside operation.",
    );
  const prior = state.orders.find((o) => o.id === op.orderId);
  // Automation may already have prepared this operation. Reuse only that
  // untouched single-line draft. Never destroy a buyer's edits or other lots.
  if (
    prior &&
    (!prior.autoOutside ||
      prior.status !== "draft" ||
      prior.lines.length !== 1 ||
      prior.rfqId)
  )
    reject(
      409,
      "This operation already has an order. Review the existing order first.",
    );
  return op;
}

export async function convertRfq(
  db,
  identity,
  state,
  q,
  command,
  team,
  now,
  revisions,
) {
  const vendor = q.vendors.find((v) =>
    v.offers.some((o) => o.id === q.selectedId),
  );
  const bid = vendor?.offers.at(-1);
  if (
    q.stage !== "approved" ||
    q.orderId ||
    !bid ||
    bid.id !== q.selectedId ||
    bid.round !== q.round
  )
    reject(
      409,
      "Complete both approvals on the current offer before creating a purchase order.",
    );
  await verifySource(db, identity, state, q, revisions);
  const service = q.scope === "operation";
  const op = service
    ? await chooseService(db, identity, state, q, command, revisions)
    : null;
  // Quotes may predate the job. Bind the approved files to the actual
  // selected release, including retained files from earlier rounds.
  if (op?.releaseId)
    checkDrawings(
      await releaseDrawings(db, identity.ownerId, [op]),
      q.files,
      q.revision,
    );
  const prior =
    q.replacesOrderId && state.orders.find((o) => o.id === q.replacesOrderId);
  if (
    q.replacesOrderId &&
    (!prior?.rfqRevisionCancelled ||
      prior.rfqId !== q.id ||
      prior.status !== "cancelled" ||
      prior.vendorId !== vendor.id ||
      (prior.lines[0].workOrderId || "") !== (op?.workOrderId || ""))
  )
    reject(409, "Match the cancelled order's supplier and work order.");
  const line = { quantity: q.quantity, unitCents: bid.unitCents };
  if (service)
    Object.assign(line, {
      projectId: q.projectId,
      itemId: q.itemId,
      opId: op.opId,
      workOrderId: op.workOrderId || "",
      service: true,
      specRevision: op.specState?.revision || "",
    });
  else line.stockId = q.stockId;
  if (!command.expectedDate) reject(400, "Enter a delivery date.");
  const order = {
    id: op?.orderId || "",
    vendorId: vendor.id,
    buyerId:
      team.features?.team === false
        ? team.ownerPersonId
        : command.buyerId || team.ownerPersonId,
    expectedDate: command.expectedDate,
    reference: "RFQ-" + q.number,
    notes: command.notes || "",
    lines: [line],
  };
  const result = service
    ? await saveRouteOrder(
        db,
        identity,
        state,
        { action: "saveRouteOrder", order },
        team,
        now,
        revisions,
        q,
      )
    : applyInventory(state, { action: "saveOrder", order }, team, now);
  const po = state.orders.find((o) => o.id === result.orderId);
  Object.assign(po, {
    ...(prior && { replacesOrderId: prior.id }),
    rfqId: q.id,
    rfqNumber: q.number,
    rfqScope: q.scope,
    rfqRound: q.round,
    rfqRevision: q.revision,
    rfqFiles: q.files,
    rfqOfferId: bid.id,
    rfqInstructions: q.instructions,
    rfqTerms: bid.terms,
    rfqLeadDays: bid.leadDays,
    ...(op && { rfqSourceVendorId: op.vendorId }),
  });
  q.orderId = po.id;
  q.stage = "ordered";
  return po;
}

async function verifySource(db, identity, state, q, revisions) {
  const current = await sourceFor(db, identity, state, q, revisions);
  if (Object.keys(current).some((k) => current[k] !== q[k]))
    reject(
      409,
      "The source of this quote changed. Review and reissue the RFQ.",
    );
}

// Conversion and placement are separate commits, sometimes days apart.
// A changed operation must not inherit an earlier engineering approval.
export async function verifyRfqPlacement(
  db,
  identity,
  state,
  command,
  revisions,
) {
  const order = state.orders.find((o) => o.id === command.orderId);
  if (!order?.rfqId) return;
  const q = state.rfqs.find((r) => r.id === order.rfqId);
  if (
    !q ||
    q.orderId !== order.id ||
    q.selectedId !== order.rfqOfferId ||
    q.stage !== "ordered"
  )
    reject(409, "The linked RFQ has changed.");
  await verifySource(db, identity, state, q, revisions);
  const signed = await releaseDrawings(db, identity.ownerId, order.lines);
  checkDrawings(signed, q.files, q.revision);
  checkDrawings(signed, order.rfqFiles || [], order.rfqRevision);
}
