// A route order is a normal purchase order with validated references back
// to the operation or batch that requested each line. Never trust client
// part names, directory names, file URLs, stock IDs or receipt state.
import {
  resolveEntry,
  operationStatus,
} from "../../assets/manufacturing/workflow.js";
import { matchStock } from "../../assets/inventory-client.js";
import { applyInventory } from "./inventory-model.js";
import { inventorySource } from "./inventory-source.js";
import { ownedProject, statement, uuid } from "./project-state.js";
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
), totals AS (
  SELECT item_id,MIN(id) AS occurrenceId,SUM(qty) AS quantity,unit
  FROM active GROUP BY item_id,unit
)
SELECT i.id,i.part_number,i.name,t.quantity,t.unit,t.occurrenceId,s.product_id,
 json_extract(i.fields,'$.cad_links') AS cad,
 json_extract(i.fields,'$.manufacturing.quantity') AS estimate,
 json_extract(i.fields,'$.manufacturing.operations') AS operations
FROM totals t
JOIN engine_items i ON i.id=t.item_id AND i.project_id=?
LEFT JOIN engine_selections s ON i.project_id=s.project_id AND i.id=s.id
WHERE i.kind='part' AND i.is_assembly=0 AND
 COALESCE(json_extract(i.fields,'$.supply'),CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
ORDER BY i.part_number,i.name,i.id,t.unit='pcs' DESC,t.unit`;

const drawingQuery = `SELECT m.item_id,f.id,f.name FROM engine_media m JOIN engine_files f
  ON f.project_id=m.project_id AND f.id=m.file_id
  WHERE m.project_id=? AND m.role='drawing' AND m.active=1 AND f.state='ready'
  AND f.content_type='application/pdf' ORDER BY m.created_at DESC`;

const openOrder = (o) => ["draft", "ordered", "partial"].includes(o.status);
const rowKey = (l) =>
  l.batchId ? "batch/" + l.batchId : [l.projectId, l.itemId, l.opId].join("/");
const cents = (op, quantity) =>
  op.partCost != null
    ? Math.round(op.partCost * 100)
    : op.batchCost != null
      ? Math.round((op.batchCost * 100) / quantity)
      : null;

function filesFor(row, drawings) {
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

export async function routeCandidates(db, identity, state, projectId) {
  const candidates = [];
  if (!projectId) return { candidates };
  const project = await ownedProject(db, projectId, identity.ownerId);
  const [parts, pdfs] = await db.batch([
    statement(db, partsQuery, projectId, projectId, projectId),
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
  const seen = new Set();
  for (const row of parts.results) {
    const common = {
      projectId,
      itemId: row.id,
      partName: row.name,
      partNumber: row.part_number || "",
      occurrenceId: row.occurrenceId,
      unit: row.unit,
      productId: row.product_id || "",
    };
    const ops = JSON.parse(row.operations || "[]");
    for (const op of ops) {
      if (
        op.source !== "outside" ||
        operationStatus(ops, op).action !== "order"
      )
        continue;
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
      const quantity = row.estimate || Math.round(row.quantity * 10000) / 10000;
      const order = linked.get(key);
      candidates.push({
        ...common,
        ...filesFor(row, drawings),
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
        lot: "",
      });
    }
    for (const batch of active) {
      const step = batch.steps[batch.index];
      if (
        batch.itemId !== row.id ||
        step?.kind !== "buy" ||
        batch.unit !== row.unit
      )
        continue;
      candidates.push({
        ...common,
        ...filesFor(row, drawings),
        opId: batch.opId || "",
        batchId: batch.id,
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
  const prior = matchStock(state.items, part, true);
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
    fail("Select between 1 and 40 ready parts.");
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
      part.itemId !== line.itemId ||
      projectId !== line.projectId ||
      (line.opId || "") !== part.opId ||
      part.vendorId !== input.vendorId ||
      (part.orderId && part.orderId !== prior?.id)
    )
      fail(
        "Choose ready parts for the same vendor that are not already on another PO.",
        409,
      );
    ready.delete(rowKey(line));
    if (part.batchId && line.quantity !== part.quantity)
      fail("Use the full batch quantity for this outside service.");
    if (part.unit === "pcs" && !Number.isInteger(line.quantity))
      fail("Enter a whole number of pieces.");
    const service = !!part.batchId || line.service === true;
    if (!part.batchId && typeof line.service !== "boolean")
      fail("Choose a purchased part or outside service.");
    const drawings = selection(line.drawings, part.drawings, "fileId");
    const models = selection(line.models, part.models, "url");
    drawings.forEach((d) => drawingIds.add(d.fileId));
    models.forEach((d) => modelUrls.add(d.url));
    if (drawingIds.size > 20 || modelUrls.size > 20)
      fail("Choose up to 20 drawings and 20 model links per PO.");
    const description = [part.partNumber, part.partName, part.opTitle, part.lot]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 240);
    const stockId = service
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
      projectId,
      itemId,
      opId,
      batchId,
      partName,
      partNumber,
      opTitle,
      lot,
      occurrenceId,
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
