import { normalizeCadLinks } from "../../assets/cad-link-model.js";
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
  "reissue",
  "decide",
  "note",
];
const vendorActions = ["note", "confirm", "request"];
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
function modelLinks(models = []) {
  if (!Array.isArray(models) || models.length > 20)
    reject(400, "Choose up to 20 model files.");
  return models.map((model) => {
    const name = value(model?.name, "a model filename", 200, true);
    const url = value(model?.url, "a Dropbox file link", 4096, true);
    try {
      normalizeCadLinks([{ name, url, kind: "file", id: crypto.randomUUID() }]);
      if (/^\/(?:scl\/fi|s)\/[^/]+\//.test(new URL(url).pathname))
        return { name, url };
    } catch {}
    reject(400, "Choose a Dropbox link to an individual model file.");
  });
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
  const models = modelLinks(body.models);
  const drawings = await selectDrawings(env, ownerId, order.id, body.drawings);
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
  const data = { order, revision: ctx.revision, portal: null };
  if (!ctx.portal) return data;
  const display = (entry) => ({
    ...releaseOf(entry),
    drawings: entry.drawings.map(({ fileId, name, projectId }) =>
      ctx.admin ? { fileId, name, projectId } : { fileId, name },
    ),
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
      releases: releases.map(display),
      invitationId: ctx.portal.invitationId,
      active: ctx.active,
      expiresAt: ctx.expiresAt,
    });
  return data;
}
