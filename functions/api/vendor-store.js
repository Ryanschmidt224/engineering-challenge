// Portals have their own revision. Vendor responses cannot change quantities,
// post receipts or invalidate unrelated edits to the inventory ledger.
import { statement, uuid } from "./project-state.js";
import { sha256 } from "./project-command.js";

export function reject(status, message) {
  throw Object.assign(Error(message), { status });
}
export const outstanding = (order) =>
  ["ordered", "partial"].includes(order.status);
export const invalidLink = () =>
  reject(
    401,
    "This vendor link is unavailable. Ask the buyer for a new invitation.",
  );
const changed = () =>
  reject(
    409,
    "The order or portal changed. Refresh and review it before trying again.",
  );
const schema = [
  `CREATE TABLE IF NOT EXISTS vendor_portals(
   owner_id TEXT NOT NULL, order_id TEXT NOT NULL, revision TEXT NOT NULL,
   access_hash TEXT UNIQUE, expires_at TEXT NOT NULL,
   payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(owner_id,order_id))`,
  `CREATE TABLE IF NOT EXISTS vendor_portal_operations(
   owner_id TEXT NOT NULL, order_id TEXT NOT NULL, operation_id TEXT NOT NULL,
   revision TEXT NOT NULL, request_hash TEXT NOT NULL, issued_hash TEXT UNIQUE,
   created_at TEXT NOT NULL, PRIMARY KEY(owner_id,order_id,operation_id))`,
];
const installed = async (db) =>
  !!(await db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='vendor_portals'",
    )
    .first());

export async function ownerRecord(db, ownerId, orderId) {
  if (!uuid(orderId)) reject(404, "Order unavailable.");
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_records'",
      )
      .first())
  )
    reject(404, "Order unavailable.");
  const order = await statement(
    db,
    "SELECT payload FROM inventory_records WHERE owner_id=? AND kind='orders' AND id=?",
    ownerId,
    orderId,
  ).first();
  if (!order) reject(404, "Order unavailable.");
  const row = (await installed(db))
    ? await statement(
        db,
        "SELECT * FROM vendor_portals WHERE owner_id=? AND order_id=?",
        ownerId,
        orderId,
      ).first()
    : null;
  return record(order.payload, row, true);
}
function record(raw, row, admin) {
  const order = JSON.parse(raw);
  const liveLink =
    !!row?.access_hash && Date.parse(row.expires_at) > Date.now();
  const active = liveLink && outstanding(order);
  // A revised RFQ stops work on the old PO. Keep a cancellation notice
  // available to its existing recipient, never the old files or messages.
  const cancelled =
    liveLink &&
    order.status === "cancelled" &&
    order.rfqRevisionCancelled === true;
  if (!admin && !active && !cancelled) invalidLink();
  return {
    order,
    admin,
    active,
    cancelled,
    revision: row?.revision || "",
    portal: row ? JSON.parse(row.payload) : null,
    hash: row?.access_hash || null,
    expiresAt: row?.expires_at || "",
    raw,
  };
}
export async function vendorRecord(db, tokenHash) {
  if (!(await installed(db))) invalidLink();
  const row = await statement(
    db,
    `SELECT p.*,i.payload AS purchase FROM vendor_portals p JOIN inventory_records i
   ON i.owner_id=p.owner_id AND i.id=p.order_id AND i.kind='orders' WHERE p.access_hash=?`,
    tokenHash,
  ).first();
  if (!row) invalidLink();
  return { ownerId: row.owner_id, ...record(row.purchase, row, false) };
}

// Only the summary needed to follow up on an order is visible on its task.
export async function vendorProgress(db, ownerId) {
  if (!(await installed(db))) return new Map();
  const records = await statement(
    db,
    `SELECT order_id,
     json_extract(payload,'$.shipDate') AS ship,
     (SELECT COALESCE(SUM(json_extract(value,'$.quantity')),0) FROM json_each(payload,'$.shipments')) AS shipped,
     COALESCE(json_array_length(payload,'$.shipments'),0) AS shipmentCount,
     json_extract(payload,'$.shipments[#-1].at') AS lastShipment,
     json_extract(payload,'$.request.decision') AS decision,
     json_extract(payload,'$.events[#-1].at') AS last_event,
     access_hash IS NOT NULL AND expires_at>? AS active
   FROM vendor_portals WHERE owner_id=?`,
    new Date().toISOString(),
    ownerId,
  ).all();
  return new Map(records.results.map((row) => [row.order_id, row]));
}

// A durable fingerprint both de-duplicates retries and prevents a revoked
// invitation from being brought back by reusing its original secret.
export async function savePortal(db, ctx, body, mutate) {
  const { ownerId, order, admin } = ctx;
  const { operationId, expectedRevision } = body;
  if (
    !uuid(operationId) ||
    !(expectedRevision === "" || uuid(expectedRevision))
  )
    reject(400, "A portal revision and operation ID are required.");
  if (!outstanding(order))
    reject(409, "Only a placed, open purchase order can be shared or changed.");
  if (!ctx.portal) {
    if (body.action !== "issue" || !admin)
      reject(409, "Issue this order first.");
    await db.batch(schema.map((sql) => db.prepare(sql)));
  }
  const fingerprint = await sha256(
    JSON.stringify([admin ? "owner" : ctx.hash, body]),
  );
  const replay = async () => {
    const found = await statement(
      db,
      "SELECT revision,request_hash FROM vendor_portal_operations WHERE owner_id=? AND order_id=? AND operation_id=?",
      ownerId,
      order.id,
      operationId,
    ).first();
    if (!found) return false;
    if (found.request_hash !== fingerprint) changed();
    return true;
  };
  if (await replay()) return false;
  if (expectedRevision !== ctx.revision) changed();
  const now = new Date().toISOString();
  const before = ctx.hash;
  await mutate(ctx, body, now);
  const revision = crypto.randomUUID(),
    payload = JSON.stringify(ctx.portal);
  if (
    body.action !== "revoke" &&
    new TextEncoder().encode(payload).length > (admin ? 1400000 : 1200000)
  )
    reject(409, "This conversation is full. Contact the buyer to continue.");
  const invitation = ["issue", "renew"].includes(body.action) ? ctx.hash : null;
  if (invitation === before && invitation)
    reject(400, "Use a new private link.");
  // Read and check the actual order again in this transaction so a simultaneous
  // cancellation, receipt, expiry or rotation wins over a stale response.
  const [gate] = await db.batch([
    statement(
      db,
      `INSERT INTO vendor_portal_operations(owner_id,order_id,operation_id,revision,request_hash,issued_hash,created_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM inventory_records WHERE owner_id=? AND kind='orders' AND id=? AND payload=?
      ) AND COALESCE((SELECT revision FROM vendor_portals WHERE owner_id=? AND order_id=?),'')=?
      AND (?=1 OR EXISTS(SELECT 1 FROM vendor_portals WHERE owner_id=? AND order_id=? AND access_hash=? AND expires_at>?))
      ${ctx.settingsRevision ? "AND (SELECT revision FROM website_settings WHERE id='global')=?" : ""}
      ON CONFLICT DO NOTHING`,
      ownerId,
      order.id,
      operationId,
      revision,
      fingerprint,
      invitation,
      now,
      ownerId,
      order.id,
      ctx.raw,
      ownerId,
      order.id,
      expectedRevision,
      admin ? 1 : 0,
      ownerId,
      order.id,
      before,
      new Date().toISOString(),
      ...(ctx.settingsRevision ? [ctx.settingsRevision] : []),
    ),
    statement(
      db,
      `INSERT INTO vendor_portals(owner_id,order_id,revision,access_hash,expires_at,payload)
      SELECT ?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM vendor_portal_operations WHERE owner_id=? AND order_id=? AND operation_id=? AND revision=?
      ) ON CONFLICT(owner_id,order_id) DO UPDATE SET revision=excluded.revision,
        access_hash=excluded.access_hash, expires_at=excluded.expires_at,payload=excluded.payload`,
      ownerId,
      order.id,
      revision,
      ctx.hash,
      ctx.expiresAt,
      payload,
      ownerId,
      order.id,
      operationId,
      revision,
    ),
  ]);
  if (!gate.meta.changes && !(await replay())) changed();
  return !!gate.meta.changes;
}
