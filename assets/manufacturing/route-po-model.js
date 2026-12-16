// A batch is its own order line even when several lots use one operation.
export const lineKey = (line) =>
  line.batchId || [line.projectId, line.itemId, line.opId].join("/");

export function linkedOrder(orders, source) {
  let received;
  const key = lineKey(source);
  for (const order of orders) {
    if (!order.routeOrder || order.status === "cancelled") continue;
    if (!order.lines.some((line) => lineKey(line) === key)) continue;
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
      order.lines.every((line) => line.projectId === source.projectId),
  );
}

export function partTitle(line) {
  return [line.partNumber, line.partName || line.description, line.lot]
    .filter(Boolean)
    .join(" · ");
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
    quantity,
    unitCents: unitCents ?? null,
    service:
      !!batchId ||
      (candidate.service ??
        /anodiz|anodis|heat[ -]?treat|plat(e|ing)|coat(ing)?\b|polish|passivat|black oxide|paint|finish|engrave|grind|blast|debur|inspect/i.test(
          opTitle,
        )),
    drawings: [],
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
          quantity,
          unitCents,
          service,
          drawings,
          models,
        }) => ({
          projectId,
          itemId,
          opId,
          ...(batchId ? { batchId } : {}),
          quantity,
          unitCents,
          service,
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
  const matches = candidates.filter(
    (c) =>
      c.projectId === source.projectId &&
      c.vendorId === draft.vendorId &&
      (!c.orderId || c.orderId === draft.id),
  );
  const choices = new Map(matches.map((c) => [lineKey(c), c]));
  for (const line of draft.lines)
    if (!choices.has(lineKey(line))) choices.set(lineKey(line), line);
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
