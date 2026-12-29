import { releaseDrawings, checkDrawings } from "./supplier-drawings.js";
import { sha256 } from "./project-command.js";
import { selectDrawings } from "./vendor-files.js";
import { reject } from "./vendor-store.js";

// Keep PO dates in the same business time zone as the site's backup dates.
const orderDay = (iso) => {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Phoenix",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const fields = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return [fields.year, fields.month, fields.day].join("-");
};
const ownerActions = [
  "issue",
  "renew",
  "revoke",
  "private",
  "voidShipment",
  "reissue",
  "decide",
  "note",
];
const vendorActions = ["note", "confirm", "request", "ship"];
function value(
  input = "",
  label,
  max = 2000,
  required = false,
  multiline = false,
) {
  if (
    typeof input !== "string" ||
    input.length > max ||
    (required && !input.trim()) ||
    (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(
      input,
    )
  )
    reject(400, "Enter " + label + " of up to " + max + " characters.");
  return input.trim();
}
const message = (body) => value(body.text, "a message", 2000, true, true);
export async function accessHash(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    reject(400, "Generate a new invitation link.");
  return sha256("vendor-order/v1/" + token);
}
async function invite(ctx, body, now) {
  const portal = ctx.portal;
  portal.contact = value(body.contact, "a contact name", 100, true);
  portal.email = value(body.email, "an email address", 200, true);
  if (
    !/^[^\s@,;:<>?#&%]+@[^\s@,;:<>?#&%]+\.[^\s@,;:<>?#&%]+$/.test(portal.email)
  )
    reject(400, "Enter one vendor email address.");
  ctx.hash = await accessHash(body.token);
  portal.invitationId = crypto.randomUUID();
  ctx.expiresAt = new Date(Date.parse(now) + 30 * 86400000).toISOString();
}
// A shipment is a vendor statement only. It never receives a part or
// increments on-hand stock. Prior physical receipts may predate the link.
function remainingToShip(order, portal, index) {
  const line = order.lines[index];
  const dispatched = (portal.shipments || []).reduce(
    (total, row) => (row.line === index ? row.dispatched : total),
    0,
  );
  const rejected = line.rejected || 0;
  const arrived =
    (line.received || 0) + (line.pendingInspection || 0) + rejected;
  return Math.max(
    0,
    Math.round(
      (line.quantity + rejected - Math.max(dispatched, arrived)) * 10000,
    ) / 10000,
  );
}
function recordShipment(body, order, portal, at) {
  if (!portal.confirmedAt)
    reject(409, "Confirm this PO revision before recording a shipment.");
  const { line, quantity } = body;
  if (!Number.isInteger(line) || line < 0 || line >= order.lines.length)
    reject(400, "Select an order line.");
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    Math.round(quantity * 10000) / 10000 !== quantity ||
    quantity > remainingToShip(order, portal, line)
  )
    reject(400, "Choose a positive quantity up to the remaining amount.");
  if (
    order.lines[line].unit.normalize("NFKC").trim().toLowerCase() === "pcs" &&
    !Number.isInteger(quantity)
  )
    reject(400, "Use whole pieces on this order.");
  const tracking = value(body.tracking, "shipment tracking", 180);
  const item = order.lines[line];
  const dispatched =
    item.quantity +
    (item.rejected || 0) -
    remainingToShip(order, portal, line) +
    quantity;
  (portal.shipments ??= []).push({
    line,
    quantity,
    tracking,
    at,
    label: portal.label,
    dispatched,
  });
  return [
    "Line " + (line + 1),
    item.sku || item.description,
    quantity + " " + item.unit + " shipped",
    tracking,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Only the buyer may withdraw a mistaken notice. Retain the original
// dispatch and its correction separately from the active shipment count.
// Undo in reverse order per line because dispatched is a running balance.
function voidableShipments(order, shipments = []) {
  // Index once per line, even for vendors that send many split deliveries.
  const latest = new Map();
  shipments.forEach(({ line }, i) => latest.set(line, i));
  return [...latest.values()].filter((index) => {
    const row = shipments[index],
      line = order.lines[row.line];
    const arrived =
      (line.received || 0) +
      (line.pendingInspection || 0) +
      (line.rejected || 0);
    return (
      Math.round((row.dispatched - row.quantity) * 10000) >=
      Math.round(arrived * 10000)
    );
  });
}
function voidShipment(body, order, portal, actor, at) {
  const { index } = body;
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    !voidableShipments(order, portal.shipments).includes(index)
  )
    reject(
      409,
      "Only the last unreceived shipment on a line can be withdrawn.",
    );
  const reason = message(body);
  const [original] = portal.shipments.splice(index, 1);
  (portal.voidedShipments ??= []).push({ original, reason, actor, at });
  return [
    "Shipment notice withdrawn",
    "line " + (original.line + 1),
    original.quantity + " " + order.lines[original.line].unit,
    original.tracking,
    reason,
  ]
    .filter(Boolean)
    .join(" · ");
}

function releaseOf({ label, issuedAt, drawings, models, instructions }) {
  return { label, issuedAt, drawings, models, instructions };
}
async function release(env, ctx, body, now) {
  const { portal, order, ownerId } = ctx;
  const label = value(body.label, "a revision", 50, true);
  if (portal.label) {
    if (
      [portal, ...portal.releases].some(
        (old) => old.label.toLowerCase() === label.toLowerCase(),
      )
    )
      reject(400, "Choose a revision that has not been issued on this order.");
    portal.releases.push(releaseOf(portal));
  }
  const instructions = value(
    body.instructions,
    "instructions",
    2000,
    false,
    true,
  );
  if (
    body.models !== undefined &&
    (!Array.isArray(body.models) || body.models.length)
  )
    reject(400, "Select saved models instead of sharing a live link.");
  const models = [];
  // A quote was approved against one package. A newer CAD upload must
  // never silently change the first vendor release of that purchase.
  const fromQuote = !!(order.rfqId && !portal.label);
  if (
    fromQuote &&
    (label !== order.rfqRevision ||
      body.drawings?.length ||
      instructions !== (order.rfqInstructions || "").trim())
  )
    reject(409, "Issue the approved RFQ package before changing a revision.");
  const signed = await releaseDrawings(env.WORKSHOP_DB, ownerId, order.lines);
  const drawings = fromQuote
    ? order.rfqFiles || []
    : await selectDrawings(env, ownerId, order.id, body.drawings, signed);
  checkDrawings(signed, drawings, fromQuote ? order.rfqRevision : undefined);
  Object.assign(portal, {
    label,
    instructions,
    drawings,
    models,
    issuedAt: now,
    request: null,
    confirmedAt: "",
    shipDate: "",
    jobNumber: "",
  });
}
export async function changeRelease(env, ctx, body, now) {
  const { admin, order } = ctx;
  const kind = body.action;
  if (!(admin ? ownerActions : vendorActions).includes(kind))
    reject(403, "Action unavailable.");
  if (kind === "issue") {
    if (ctx.portal)
      reject(
        409,
        "This order was already issued. Review the current revision.",
      );
    ctx.portal = { events: [], releases: [], privateNotes: [] };
  }
  const p = ctx.portal;
  const actor = admin ? ctx.actor : p.contact;
  const event = (text) =>
    p.events.push({ actor, kind, text, at: now, label: p.label });
  switch (kind) {
    case "issue":
      await invite(ctx, body, now);
      await release(env, ctx, body, now);
      event("Order issued. Please confirm the revision and ship date.");
      break;
    case "renew":
      await invite(ctx, body, now);
      break;
    case "revoke":
      ctx.hash = null;
      break;
    case "reissue":
      if (order.rfqId)
        reject(
          409,
          "Revise the RFQ to obtain fresh approval for a changed package.",
        );
      await release(env, ctx, body, now);
      event(
        "Updated files and instructions issued. Please review the revision and confirm again.",
      );
      break;
    case "private":
      p.privateNotes.push({ text: message(body), actor, at: now });
      break;
    case "note":
      event(message(body));
      break;
    case "confirm": {
      const day = value(body.shipDate, "a ship date", 10, true);
      const date = Date.parse(day + "T00:00:00Z");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(date) ||
        new Date(date).toISOString().slice(0, 10) !== day ||
        day < orderDay(order.orderedAt)
      )
        reject(
          400,
          "Choose a valid ship date on or after the purchase order date.",
        );
      const change = !!p.confirmedAt;
      p.shipDate = day;
      p.jobNumber = value(body.jobNumber, "a vendor job number", 100);
      p.confirmedAt = now;
      event(
        (change
          ? "Updated ship date to "
          : "Confirmed this revision for shipment on ") +
          day +
          "." +
          (p.jobNumber ? " Job " + p.jobNumber + "." : ""),
      );
      break;
    }
    case "voidShipment":
      event(voidShipment(body, order, p, actor, now));
      break;
    case "ship":
      event(recordShipment(body, order, p, now));
      break;
    case "request":
      if (p.request && !p.request.decision)
        reject(409, "A change request is already awaiting a decision.");
      p.request = { text: message(body), decision: "", reply: "" };
      event(p.request.text);
      break;
    case "decide":
      if (!p.request || p.request.decision)
        reject(409, "No change request is awaiting approval.");
      if (!["approved", "declined"].includes(body.decision))
        reject(400, "Approve or decline this request.");
      p.request.decision = body.decision;
      p.request.reply = value(body.reply, "a reply", 2000, false, true);
      event(
        (
          "Request " +
          body.decision +
          " for this revision. " +
          p.request.reply
        ).trim(),
      );
      break;
  }
}

// An explicit projection keeps account details, internal IDs, R2 keys,
// private notes, prior file manifests and receiving records off vendor clients.
export function publicOrder(ctx) {
  if (!ctx.admin && ctx.cancelled)
    return {
      order: { number: ctx.order.number, status: "cancelled" },
      cancelled: true,
      revision: ctx.revision,
      portal: null,
    };
  const {
    number,
    vendor,
    buyer,
    status,
    orderedAt,
    expectedDate,
    notes,
    lines,
  } = ctx.order;
  const order = {
    number,
    vendor,
    buyer,
    status,
    orderedAt,
    expectedDate,
    notes,
    orderedDate: orderDay(orderedAt),
    lines: lines.map(
      ({ sku, description, quantity, unit, unitCents, specs }) => ({
        sku,
        description,
        quantity,
        unit,
        unitCents,
        ...(specs?.length && {
          specs: specs.map(({ label, value }) => ({ label, value })),
        }),
      }),
    ),
  };
  const safeFile = ({ fileId, name, projectId, model }) => ({
    fileId,
    name,
    ...(ctx.admin && { projectId }),
    ...(model && { model: true }),
  });
  if (ctx.order.rfqId) {
    // Only the successful supplier's terms belong on this document.
    order.rfqTerms = ctx.order.rfqTerms || "";
    order.rfqLeadDays = ctx.order.rfqLeadDays;
    order.scope =
      ctx.order.rfqScope === "operation"
        ? "Outside operation"
        : "Finished part";
  }
  if (ctx.admin && ctx.order.rfqId)
    order.rfqPackage = {
      label: ctx.order.rfqRevision,
      instructions: ctx.order.rfqInstructions || "",
      drawings: (ctx.order.rfqFiles || []).map(safeFile),
    };
  const data = {
    order,
    revision: ctx.revision,
    portal: null,
    ...(ctx.admin && ctx.cancelled && { cancelled: true }),
  };
  if (!ctx.portal) return data;
  const display = (entry) => ({
    ...releaseOf(entry),
    drawings: entry.drawings.map(safeFile),
  });
  const {
    shipDate,
    jobNumber,
    confirmedAt,
    request,
    events,
    contact,
    email,
    privateNotes,
    releases,
  } = ctx.portal;
  data.portal = {
    ...display(ctx.portal),
    shipments: (ctx.portal.shipments || []).map(
      ({ line, quantity, tracking, at, label }) => ({
        line,
        quantity,
        tracking,
        at,
        label,
      }),
    ),
    remaining: lines.map((_, index) =>
      remainingToShip(ctx.order, ctx.portal, index),
    ),
    shipDate,
    jobNumber,
    confirmedAt,
    request,
    events,
  };
  if (ctx.admin)
    Object.assign(data.portal, {
      contact,
      email,
      privateNotes,
      voidable: voidableShipments(ctx.order, ctx.portal.shipments),
      releases: releases.map(display),
      invitationId: ctx.portal.invitationId,
      active: ctx.active,
      expiresAt: ctx.expiresAt,
    });
  return data;
}
