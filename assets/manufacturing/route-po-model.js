import { revisionLetter } from "../project-presentation.js";
// A batch is its own order line even when several lots use one operation.
export const lineKey = (line) =>
  line.batchId || [line.projectId, line.itemId, line.opId].join("/");

export function linkedOrder(orders, source) {
  let received;
  const key = lineKey(source);
  for (const order of orders) {
    if (!order.routeOrder) continue;
    const line = order.lines.find((entry) => lineKey(entry) === key);
    if (!line) continue;
    if (order.status === "cancelled") {
      // A shared order can close after one job has been fully received.
      if (line.workOrderId && line.received === line.quantity) received = order;
      continue;
    }
    if (order.status !== "received") return order;
    received = order;
  }
  return received;
}

export function sameProjectDrafts(orders, source) {
  return orders.filter(
    (order) =>
      order.routeOrder &&
      order.status === "draft" &&
      order.vendorId === source.vendorId &&
      order.lines.length < 40 &&
      order.lines.every(
        (line) =>
          line.projectId === source.projectId &&
          (line.itemId !== source.itemId ||
            line.workOrderId !== source.workOrderId ||
            !line.opId ||
            !source.opId ||
            (line.batchId && source.batchId)),
      ),
  );
}

export function partTitle(line) {
  return [
    line.partNumber,
    line.releaseLevel && "Rev " + revisionLetter(line.releaseLevel),
    line.partName || line.description,
    line.lot,
  ]
    .filter(Boolean)
    .join(" · ");
}

// A shared drawing follows its operation. A replacement must never leave
// the prior PDF checked on a draft. Keep any additional buyer-selected files.
function syncDrawingChoices(line, candidate) {
  const previous = line.specState?.drawingIds || [];
  const current = candidate.specState?.drawingIds || [];
  line.specState = candidate.specState;
  if (!previous.length && !current.length) return;
  const chosen = new Map(
    (line.drawings || [])
      .filter((file) => !previous.includes(file.fileId))
      .map((file) => [file.fileId, file]),
  );
  for (const file of candidate.drawings || [])
    if (current.includes(file.fileId)) chosen.set(file.fileId, file);
  line.drawings = [...chosen.values()];
}

// Mark common finishing operations as services. The buyer can override
// this per direct line. A batch always follows its own putaway steps.
export function newLine(candidate) {
  const { projectId, itemId, opId, batchId, quantity, unitCents, opTitle } =
    candidate;
  return {
    projectId,
    itemId,
    opId,
    ...(batchId ? { batchId } : {}),
    ...(candidate.workOrderId && { workOrderId: candidate.workOrderId }),
    quantity,
    unitCents: unitCents ?? null,
    service:
      !!batchId ||
      (candidate.service ??
        /anodiz|anodis|heat[ -]?treat|plat(e|ing)|coat(ing)?\b|polish|passivat|black oxide|paint|finish|engrave|grind|blast|debur|inspect/i.test(
          opTitle,
        )),
    specState: candidate.specState,
    drawings:
      candidate.drawings?.filter((d) =>
        candidate.specState?.drawingIds.includes(d.fileId),
      ) || [],
    models: [],
  };
}

export function orderDraft(candidate, order, team) {
  const lines = order ? structuredClone(order.lines) : [];
  if (!lines.some((line) => lineKey(line) === lineKey(candidate)))
    lines.push(newLine(candidate));
  return {
    ...(order && { id: order.id }),
    vendorId: order?.vendorId || candidate.vendorId,
    buyerId: order?.buyerId || candidate.buyerId || team.ownerPersonId,
    notes: order?.notes || "",
    expectedDate: order?.expectedDate || "",
    reference: order?.reference || "",
    lines,
  };
}

// Supply only writable fields. Server-resolved labels, inventory identity,
// receipt quantities and line IDs never travel back as instructions.
export function savePayload(draft) {
  return {
    action: "saveRouteOrder",
    order: {
      ...draft,
      lines: draft.lines.map(
        ({
          projectId,
          itemId,
          opId,
          batchId,
          workOrderId,
          quantity,
          unitCents,
          service,
          drawings,
          models,
          specState,
        }) => ({
          projectId,
          itemId,
          opId,
          ...(batchId ? { batchId } : {}),
          ...(workOrderId && { workOrderId }),
          quantity,
          unitCents,
          service,
          ...(specState && { specRevision: specState.revision }),
          drawings: (drawings || []).map(({ projectId, fileId }) => ({
            projectId,
            fileId,
          })),
          models: (models || []).map(({ name, url }) => ({ name, url })),
        }),
      ),
    },
  };
}

// Avoid clobbering saved draft contents if the ready list or its sort
// order changes. Keep newly available choices separate from saved fields.
export function lineChoices(candidates, draft, source) {
  const available = candidates.filter(
    (c) =>
      c.projectId === source.projectId &&
      c.vendorId === draft.vendorId &&
      (!c.orderId || c.orderId === draft.id),
  );
  // Sequential operations on a single part cannot be placed together.
  // Preserve a selected future operation, otherwise prefer the current
  // operation for each part. Independent lots keep their own order lines.
  const sequence = (line) =>
    line.workOrderId ? "wo/" + line.workOrderId : line.itemId;
  const selected = new Map(
    draft.lines
      .filter((line) => line.opId)
      .map((line) => [sequence(line), line]),
  );
  const preferred = new Map();
  for (const c of available) {
    if (!c.opId || selected.has(sequence(c))) continue;
    const current = preferred.get(sequence(c));
    if (!current || (current.upcoming && !c.upcoming))
      preferred.set(sequence(c), c);
  }
  const matches = available.filter((c) => {
    if (!c.opId) return true;
    const chosen = selected.get(sequence(c)) || preferred.get(sequence(c));
    return (chosen.batchId && c.batchId) || lineKey(chosen) === lineKey(c);
  });
  const choices = new Map(matches.map((c) => [lineKey(c), c]));
  for (const line of draft.lines) {
    const latest = choices.get(lineKey(line));
    if (!latest) choices.set(lineKey(line), line);
    else {
      // A draft from before lot locking may have the wrong quantity. Use the
      // current lot during review so the buyer can save the corrected draft.
      if (latest.workOrderId || latest.batchId) line.quantity = latest.quantity;
      syncDrawingChoices(line, latest);
    }
  }
  return choices;
}

export function quantities(lines) {
  const totals = new Map();
  for (const { quantity, unit } of lines) {
    if (!(quantity > 0)) return "";
    totals.set(unit, (totals.get(unit) || 0) + Math.round(quantity * 10000));
  }
  return [...totals]
    .map(([unit, scaled]) => scaled / 10000 + " " + (unit || "pcs"))
    .join(" · ");
}
