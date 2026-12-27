import { partsOnlySQL } from "./part-storage.js";
import { materialReadiness } from "../../assets/work-order-stock.js";
// A route order is a normal purchase order with validated references back
// to the operation or batch that requested each line. Never trust client
// part names, directory names, file URLs, stock IDs or receipt state.
import {
  resolveEntry,
  operationStatus,
} from "../../assets/manufacturing/workflow.js";
import {
  specSummary,
  drawingVersion,
} from "../../assets/manufacturing/spec-model.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { canonicalJSON, sha256 } from "./project-command.js";
import { matchStock } from "../../assets/inventory-client.js";
import { applyInventory } from "./inventory-model.js";
import { inventorySource } from "./inventory-source.js";
import { ownedProject, rows, statement, uuid } from "./project-state.js";
import { finishBuy } from "./route-batches.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

const partsQuery = `WITH RECURSIVE active(id,item_id,qty,unit) AS (
  SELECT id,item_id,quantity,unit FROM engine_occurrences
  WHERE project_id=? AND parent_id IS NULL AND removed_at IS NULL
  UNION ALL
  SELECT o.id,o.item_id,a.qty*o.quantity,o.unit FROM active a
  JOIN engine_occurrences o ON o.parent_id=a.id AND o.project_id=?
  WHERE o.removed_at IS NULL
), operation_sources AS (
  SELECT *,1 AS live FROM active
  UNION ALL
  SELECT DISTINCT coalesce(o.id,''),c.item_id,0,coalesce(o.unit,'pcs'),0
  FROM json_each(?) r JOIN engine_company_parts c ON c.part_id=json_extract(r.value,'$[0]') AND c.storage_id=?
    LEFT JOIN engine_occurrences o ON o.project_id=c.storage_id AND o.item_id=c.item_id AND o.id=json_extract(r.value,'$[1]')
    WHERE (o.id IS NOT NULL OR json_extract(r.value,'$[1]') IS NULL)
      AND NOT EXISTS(SELECT 1 FROM active WHERE id=o.id)
), totals AS (
  SELECT item_id,coalesce(MIN(id) FILTER(WHERE live=1),MIN(id)) AS occurrenceId,
    GROUP_CONCAT(id) FILTER(WHERE live=1) AS placements, GROUP_CONCAT(id) FILTER(WHERE live=0) AS retired,SUM(qty) AS quantity,unit,MAX(live) AS live
  FROM operation_sources GROUP BY item_id,unit
)
SELECT i.id,k.part_id,i.part_number,i.name,t.quantity,t.unit,t.occurrenceId,t.placements,t.retired,t.live,s.product_id,
 json_extract(i.fields,'$.cad_links') AS cad,
 json_extract(i.fields,'$.manufacturing.quantity') AS estimate,
 ${partsOnlySQL("k.owner_id")} AS partsOnly,
 (i.is_assembly OR json_extract(i.fields,'$.manufacturing.workOrders')) AS production,
 json_extract(i.fields,'$.manufacturing.operations') AS operations
FROM totals t
JOIN engine_items i ON i.id=t.item_id AND i.project_id=?
JOIN engine_part_keys k ON k.project_id=i.project_id AND k.item_id=i.id
LEFT JOIN engine_selections s ON i.project_id=s.project_id AND i.id=s.id
WHERE i.kind='part' AND
 COALESCE(json_extract(i.fields,'$.supply'),CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
ORDER BY i.part_number,i.name,i.id,t.unit='pcs' DESC,t.unit`;

const drawingQuery = `SELECT m.item_id,f.id,f.name FROM engine_media m JOIN engine_files f
  ON f.project_id=m.project_id AND f.id=m.file_id
  WHERE m.project_id=? AND m.role='drawing' AND m.active=1 AND f.state='ready'
  AND lower(f.name) LIKE '%.pdf' AND lower(f.content_type) IN ('','application/pdf','application/octet-stream') ORDER BY m.created_at DESC`;

const openOrder = (o) => ["draft", "ordered", "partial"].includes(o.status);
const awaitingPick = (job) => job.assembly && materialReadiness(job).issue;
const rowKey = (l) =>
  l.batchId ? "batch/" + l.batchId : [l.projectId, l.itemId, l.opId].join("/");
const cents = (op, quantity) =>
  op.partCost != null
    ? Math.round(op.partCost * 100)
    : op.batchCost != null
      ? Math.round((op.batchCost * 100) / quantity)
      : null;

function filesFor(row, drawings, job) {
  // A released job may refer to a different workspace or an older drawing.
  // Never substitute editable drawings or live external URLs on its PO.
  if (job.releaseId)
    return {
      releaseId: job.releaseId,
      releaseLevel: job.releaseLevel,
      drawings: job.releaseFiles
        .filter(
          (file) =>
            file.kind === "drawing" &&
            /\.pdf$/i.test(file.name) &&
            ["", "application/pdf", "application/octet-stream"].includes(
              (file.content_type || "").toLowerCase(),
            ),
        )
        .map((file) => ({
          projectId: job.releaseProjectId,
          fileId: file.id,
          name: file.name,
        })),
      models: [],
    };
  const models = [];
  for (const link of JSON.parse(row.cad || "[]")) {
    if (link.kind !== "file") continue;
    try {
      const url = new URL(link.url);
      if (
        url.protocol === "https:" &&
        ["dropbox.com", "www.dropbox.com"].includes(url.hostname) &&
        !url.username &&
        !url.password &&
        !url.port &&
        /^\/(?:scl\/fi|s)\/[^/]+\//.test(url.pathname)
      )
        models.push({ name: link.name.slice(0, 200), url: link.url });
    } catch {}
  }
  return { drawings: drawings.get(row.id) || [], models };
}

// Build every specification from the authoritative saved operation. Keep
// the warning and revision out of the shared list of printed name/value pairs.
async function specifications(op, drawings) {
  if (!op?.specs) return {};
  const summary = specSummary(op.specs, drawings || []);
  const { entries, drawingIds, issues, unverified } = summary;
  return {
    specs: entries,
    specState: {
      revision: await sha256(
        canonicalJSON({
          summary,
          drawingId: op.specs.drawingId,
          files: drawingVersion(drawings || []),
        }),
      ),
      manualDrawing: !!(
        op.specs.drawingId &&
        op.specs.fields.some((f) => f.share && f.seeDrawing) &&
        !drawingIds.includes(op.specs.drawingId)
      ),
      drawingIds,
      issues,
      unverified,
    },
  };
}

export async function routeCandidates(db, identity, state, projectId) {
  const candidates = [];
  if (!projectId) return { candidates };
  const project = await ownedProject(db, projectId, identity.ownerId);
  // A job released from Parts keeps its own source even when the last
  // placement disappears. Do not count this as demand or a new manual job.
  const released = [...state.batches, ...(state.workOrders || [])]
    .filter(
      (job) =>
        job.projectId === projectId &&
        job.fromParts &&
        !job.completedAt &&
        !job.cancelledAt,
    )
    .map((job) => [job.partId, job.occurrenceId]);
  const [parts, pdfs] = await db.batch([
    statement(
      db,
      partsQuery,
      projectId,
      projectId,
      JSON.stringify(released),
      projectId,
      projectId,
    ),
    statement(db, drawingQuery, projectId),
  ]);
  const drawings = new Map(),
    linked = new Map();
  for (const file of pdfs.results) {
    if (!drawings.has(file.item_id)) drawings.set(file.item_id, []);
    drawings
      .get(file.item_id)
      .push({ projectId, fileId: file.id, name: file.name });
  }
  for (const order of state.orders)
    if (order.routeOrder && openOrder(order))
      for (const l of order.lines) linked.set(rowKey(l), order);
  const active = state.batches.filter(
    (b) => b.projectId === projectId && !b.completedAt,
  );
  const managed = new Set(active.filter((b) => b.opId).map((b) => rowKey(b)));
  const openJobs = (state.workOrders || []).filter(
    (w) => w.projectId === projectId && !w.completedAt && !w.cancelledAt,
  );
  const seen = new Set();
  for (const row of parts.results) {
    const common = {
      projectId,
      itemId: row.id,
      partId: row.part_id,
      partName: row.name,
      partNumber: row.part_number || "",
      occurrenceId: row.occurrenceId,
      unit: row.unit,
      productId: row.product_id || "",
    };
    const ops = JSON.parse(row.operations || "[]");
    // A released work order owns its copied operations and its quantity.
    // The current setup supplies no tasks or PO lines of its own.
    const placements = new Set(row.placements?.split(",")),
      retired = new Set(row.retired?.split(","));
    const jobs = openJobs.filter(
      (w) =>
        w.itemId === row.id &&
        row.unit === w.unit &&
        (placements.has(w.occurrenceId) ||
          (w.fromParts && retired.has(w.occurrenceId ?? ""))),
    );
    // A stored routing describes how to make a part. Only released work
    // can request a vendor PO once project builds have been retired.
    if (row.live && !row.production && !row.partsOnly)
      jobs.push({ operations: ops });
    for (const job of jobs) {
      for (const op of job.operations) {
        if (op.source !== "outside" || op.progress || op.reviewHold) continue;
        const status = operationStatus(job.operations, op);
        const upcoming = status.bucket === "upcoming";
        if (!upcoming && status.action !== "order") continue;
        const key = rowKey({ ...common, opId: op.id });
        if (managed.has(key) || seen.has(key)) continue;
        seen.add(key);
        const vendor = resolveEntry(
          identity.directory.vendors,
          op.vendorId,
          op.vendor,
        );
        if (!vendor || vendor.archived) continue;
        const person = resolveEntry(
          identity.directory.people,
          op.assigneeId,
          op.assignee,
        );
        const quantity =
          job.quantity ||
          row.estimate ||
          Math.round(row.quantity * 10000) / 10000;
        const order = linked.get(key);
        const files = filesFor(row, drawings, job);
        candidates.push({
          ...common,
          ...(upcoming && { upcoming: true }),
          ...files,
          ...(await specifications(op, files.drawings)),
          opId: op.id,
          opTitle: op.title,
          quantity,
          unitCents: cents(op, quantity),
          vendorId: vendor.id,
          vendor: vendor.name,
          buyerId: person?.archived ? "" : person?.id || "",
          buyer: person?.archived ? "" : person?.name || "",
          batchId: "",
          orderId: order?.id || "",
          lot: job.number || "",
          ...((job.fromParts || row.partsOnly) && { fromParts: true }),
          ...(job.id && {
            workOrderId: job.id,
            occurrenceId: job.occurrenceId,
            partNumber: job.partNumber,
            partName: job.partName,
          }),
        });
      }
    }
    for (const batch of active) {
      const step = batch.steps[batch.index];
      if (
        batch.reviewHold ||
        batch.itemId !== row.id ||
        (!row.live && !batch.fromParts) ||
        step?.kind !== "buy" ||
        batch.unit !== row.unit
      )
        continue;
      const files = filesFor(row, drawings, batch);
      candidates.push({
        ...common,
        partName: batch.partName,
        partNumber: batch.partNumber,
        ...files,
        ...(await specifications(
          ops.find((op) => op.id === batch.opId),
          files.drawings,
        )),
        opId: batch.opId || "",
        batchId: batch.id,
        occurrenceId: batch.occurrenceId,
        ...((batch.fromParts || row.partsOnly) && { fromParts: true }),
        opTitle: batch.opTitle || batch.templateName,
        lot: batch.lot,
        quantity: batch.quantity,
        unitCents: batch.unitCents ?? null,
        vendorId: batch.vendorId,
        vendor: batch.vendor,
        buyerId: step.ownerId,
        buyer: step.owner,
        orderId: batch.orderId || "",
        service: true,
      });
    }
  }
  return { candidates, projectRevision: project.revision };
}

function selection(files, available, field) {
  if (files == null) return [];
  if (!Array.isArray(files) || files.length > 20)
    fail("Select up to 20 files per type.");
  const ids = new Set();
  return files.map((file) => {
    const item = available.find(
      (a) => a[field] === file?.[field] && a.projectId === file?.projectId,
    );
    if (!item || ids.has(item[field]))
      fail("Review the current CAD files for this part.", 409);
    ids.add(item[field]);
    return item;
  });
}
function detach(state, order) {
  if (!order) return;
  for (const b of state.batches) {
    if (b.orderId !== order.id || b.completedAt) continue;
    b.orderId = b.orderNumber = b.lineId = "";
  }
}
async function stockFor(db, identity, state, part, team, now) {
  const prior = matchStock(state, part, true);
  if (prior?.archived)
    fail("Restore the archived stock item before ordering.", 409);
  if (prior) return prior.id;
  const source = await inventorySource(db, identity.ownerId, part);
  const taken = state.items.some(
    (i) =>
      i.sku.normalize("NFKC").toLowerCase() ===
      source.sku.normalize("NFKC").toLowerCase(),
  );
  return applyInventory(
    state,
    {
      action: "saveItem",
      item: {
        ...source,
        sku: taken || source.sku.length > 120 ? "" : source.sku,
        name: source.name.slice(0, 240),
        vendorId: part.vendorId,
      },
    },
    team,
    now,
  ).itemId;
}

export async function saveRouteOrder(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
) {
  const input = command.order;
  if (
    !Array.isArray(input?.lines) ||
    !input.lines.length ||
    input.lines.length > 40
  )
    fail("Select between 1 and 40 parts.");
  const prior = input.id ? state.orders.find((o) => o.id === input.id) : null;
  if (input.id && (!prior?.routeOrder || prior.status !== "draft"))
    fail("Choose a manufacturing draft.", 409);
  const projectId = input.lines[0]?.projectId;
  if (!uuid(projectId) || prior?.lines.some((l) => l.projectId !== projectId))
    fail("Choose parts from the draft's project.");
  const { candidates, projectRevision } = await routeCandidates(
    db,
    identity,
    state,
    projectId,
  );
  if (revisions.has(projectId) && revisions.get(projectId) !== projectRevision)
    fail(
      "The linked project changed. Refresh and review the purchase order.",
      409,
    );
  revisions.set(projectId, projectRevision);
  const ready = new Map(candidates.map((c) => [rowKey(c), c]));
  const lines = [],
    refs = [],
    drawingIds = new Set(),
    modelUrls = new Set();
  for (const line of input.lines) {
    if (
      !line ||
      typeof line !== "object" ||
      (line.batchId && !uuid(line.batchId)) ||
      (!line.batchId && !uuid(line.opId))
    )
      fail("Choose a valid order line.");
    const part = ready.get(rowKey(line));
    if (
      !part ||
      (line.batchId || "") !== part.batchId ||
      (line.workOrderId || "") !== (part.workOrderId || "") ||
      part.itemId !== line.itemId ||
      (line.partId && line.partId !== part.partId) ||
      projectId !== line.projectId ||
      (line.opId || "") !== part.opId ||
      part.vendorId !== input.vendorId ||
      (part.orderId && part.orderId !== prior?.id)
    )
      fail(
        "Choose parts for the same vendor that are not already on another PO.",
        409,
      );
    ready.delete(rowKey(line));
    // A later operation cannot become current if its predecessor must
    // wait for this same PO. Multiple lots of a single batch job are fine.
    if (
      part.opId &&
      refs.some(
        (ref) =>
          ref.itemId === part.itemId &&
          ref.workOrderId === part.workOrderId &&
          ref.opId &&
          (!part.batchId || !ref.batchId),
      )
    )
      fail(
        "Use separate orders for sequential operations on the same part.",
        409,
      );
    if (part.batchId && line.quantity !== part.quantity)
      fail("Use the full batch quantity for this outside service.");
    if (part.unit === "pcs" && !Number.isInteger(line.quantity))
      fail("Enter a whole number of pieces.");
    const service = !!part.batchId || line.service === true;
    if (!part.batchId && typeof line.service !== "boolean")
      fail("Choose a purchased part or outside service.");
    if (
      command.action === "saveRouteOrder" &&
      (line.specRevision ?? line.specState?.revision ?? "") !==
        (part.specState?.revision ?? "")
    )
      fail(
        "Specifications changed. Refresh and review this draft in Manufacturing.",
        409,
      );
    const drawings = selection(line.drawings, part.drawings, "fileId");
    for (const fileId of part.specState?.drawingIds || []) {
      const file = part.drawings.find((d) => d.fileId === fileId);
      if (file && !drawings.some((d) => d.fileId === fileId))
        drawings.push(file);
    }
    const models = selection(line.models, part.models, "url");
    drawings.forEach((d) => drawingIds.add(d.fileId));
    models.forEach((d) => modelUrls.add(d.url));
    if (drawingIds.size > 20 || modelUrls.size > 20)
      fail("Choose up to 20 drawings and 20 model links per PO.");
    const description = [
      part.partNumber,
      part.releaseId && "Rev " + revisionLetter(part.releaseLevel),
      part.partName,
      part.opTitle,
      part.lot,
    ]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 240);
    // Material purchased for a job feeds production. Only completion
    // of that job can post its output to the finished part's stock.
    const stockId =
      service || part.workOrderId
        ? ""
        : await stockFor(db, identity, state, part, team, now);
    lines.push({
      stockId,
      description,
      unit: part.unit,
      quantity: line.quantity,
      unitCents: line.unitCents,
    });
    const {
      itemId,
      opId,
      batchId,
      partName,
      partNumber,
      opTitle,
      lot,
      occurrenceId,
    } = part;
    refs.push({
      ...(part.workOrderId && { workOrderId: part.workOrderId }),
      ...(part.releaseId && {
        releaseId: part.releaseId,
        releaseLevel: part.releaseLevel,
      }),
      ...(part.fromParts && { fromParts: true }),
      projectId,
      itemId,
      partId: part.partId,
      opId,
      batchId,
      partName,
      partNumber,
      opTitle,
      lot,
      occurrenceId,
      ...(part.specState
        ? { specs: part.specs, specState: part.specState }
        : drawings.length
          ? { specState: { drawingIds: [], issues: [], unverified: true } }
          : {}),
      service,
      drawings,
      models,
    });
  }
  detach(state, prior);
  const result = applyInventory(
    state,
    { action: "saveOrder", order: { ...input, lines } },
    team,
    now,
  );
  const order = state.orders.find((o) => o.id === result.orderId);
  order.routeOrder = true;
  // A manually saved draft must never have additional lots appended automatically.
  delete order.autoOutside;
  order.lines.forEach((line, i) => {
    Object.assign(line, refs[i]);
    if (!line.sku && line.stockId) line.sku = line.partNumber;
    if (!line.batchId) return;
    const batch = state.batches.find((b) => b.id === line.batchId);
    Object.assign(batch, {
      orderId: order.id,
      lineId: line.id,
      orderNumber: order.number,
    });
  });
  return result;
}

// A draft may span several parts. Resolve the current step at read time
// so finishing earlier work enables the buyer without rewriting the PO.
export async function waitingDrafts(db, identity, orders, workOrders = []) {
  const waiting = new Set();
  const jobs = new Map(workOrders.map((w) => [w.id, w]));
  const refs = orders
    .filter(
      (o) =>
        o.routeOrder &&
        o.status === "draft" &&
        (identity.admin || identity.personId === o.buyerId),
    )
    .flatMap((o) =>
      o.lines
        .filter((l) => {
          if (l.batchId || !l.opId) return false;
          if (!l.workOrderId) return true;
          const job = jobs.get(l.workOrderId);
          const op = job?.operations.find((step) => step.id === l.opId);
          if (
            !op ||
            job.completedAt ||
            job.cancelledAt ||
            awaitingPick(job) ||
            operationStatus(job.operations, op).action !== "order"
          )
            waiting.add(o.id);
          return false;
        })
        .map((l) => [o.id, l.projectId, l.itemId, l.opId]),
    );
  if (!refs.length || !db) return waiting;
  const results = await rows(
    db,
    `
    SELECT json_extract(r.value, '$[0]') AS order_id,
      json_extract(r.value, '$[3]') AS op_id,
      json_extract(i.fields,'$.manufacturing.operations') AS operations
    FROM json_each(?) r
      JOIN engine_projects p ON p.id=json_extract(r.value, '$[1]')
      JOIN engine_items i ON i.project_id=p.id AND i.id=json_extract(r.value, '$[2]')
    WHERE p.owner_id=? AND p.restore_job_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`,
    JSON.stringify(refs),
    identity.ownerId,
  );
  for (const row of results) {
    const ops = JSON.parse(row.operations) || [];
    const op = ops.find((o) => o.id === row.op_id);
    if (op && operationStatus(ops, op).bucket === "upcoming")
      waiting.add(row.order_id);
  }
  return waiting;
}

// A draft opened from My tasks or Inventory must agree with what the buyer
// reviewed. The inventory admission gate rechecks this same project revision.
export async function validateRoutePlacement(
  db,
  identity,
  state,
  command,
  revisions,
) {
  const order = state.orders.find((o) => o.id === command.orderId);
  if (!order?.routeOrder || order.status !== "draft") return;
  const projectId = order.lines[0].projectId;
  const { candidates, projectRevision } = await routeCandidates(
    db,
    identity,
    state,
    projectId,
  );
  revisions.set(projectId, projectRevision);
  const ready = new Map(candidates.map((c) => [rowKey(c), c]));
  for (const line of order.lines) {
    if (
      line.workOrderId &&
      state.workOrders.some(
        (job) => job.id === line.workOrderId && awaitingPick(job),
      )
    )
      fail("Issue the assembly components before placing this order.", 409);
    const part = ready.get(rowKey(line));
    if (
      !part ||
      line.workOrderId !== part.workOrderId ||
      part.vendorId !== order.vendorId ||
      line.specState?.revision !== part.specState?.revision
    )
      fail(
        "The operation or specifications changed. Review and save the draft again in Manufacturing.",
        409,
      );
    if (part.upcoming)
      fail(
        "Finish the earlier manufacturing operations before placing this order.",
        409,
      );
    if (part.specState?.issues.length)
      fail(
        "Complete required specifications and check the drawings in Manufacturing before placing this order.",
        409,
      );
    const checked = selection(line.drawings, part.drawings, "fileId");
    if (
      part.specState?.drawingIds.some(
        (id) => !checked.some((f) => f.fileId === id),
      )
    )
      fail(
        "Review the attached drawings in Manufacturing and save the draft before placement.",
        409,
      );
    selection(line.models, part.models, "url");
  }
}

export function changeOrder(state, command, team, now) {
  const id =
    command.action === "saveOrder" ? command.order?.id : command.orderId;
  if (id && !uuid(id)) fail("Choose an existing order.");
  const order = id && state.orders.find((o) => o.id === id);
  if (!order?.routeOrder) return applyInventory(state, command, team, now);
  const batchLines = order.lines.filter((l) => l.batchId);
  switch (command.action) {
    case "saveOrder":
      fail("Edit this linked draft in Manufacturing.", 409);
      break;
    case "receive":
      if (
        batchLines.some(
          (l) =>
            Array.isArray(command.lines) &&
            command.lines.some(
              (r) => typeof r?.lineId === "string" && r.lineId.trim() === l.id,
            ),
        )
      )
        fail(
          "Confirm the batch return in Manufacturing to receive that service.",
          409,
        );
      break;
    case "cancel":
      if (
        order.status !== "draft" &&
        batchLines.some((l) => l.received < l.quantity)
      )
        fail("Finish outstanding batch returns before closing the order.", 409);
      if (order.status === "draft") detach(state, order);
      break;
    case "place":
      for (const line of batchLines) {
        const batch = state.batches.find(
          (b) =>
            b.id === line.batchId &&
            b.orderId === order.id &&
            b.lineId === line.id,
        );
        if (
          !batch ||
          batch.vendorId !== order.vendorId ||
          batch.steps[batch.index]?.kind !== "buy"
        )
          fail("Review the batch and purchase order before placement.", 409);
      }
      break;
  }
  const result = applyInventory(state, command, team, now);
  if (command.action === "place")
    for (const line of batchLines)
      finishBuy(
        state.batches.find((b) => b.id === line.batchId),
        order,
        now,
        team,
      );
  return result;
}
