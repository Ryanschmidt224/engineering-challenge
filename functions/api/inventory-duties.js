// Team changes and ordinary stock commands share the inventory head. The
// caller checks every guard before applying the writes in one D1 transaction.
import { resolveEntry } from "../../assets/manufacturing/workflow.js";
import { TeamError } from "./team-directory.js";

function updateDuties(kind, row, from, to) {
  let count = 0;
  const matches = (target, field, label) =>
    !!resolveEntry([from], target[field], label && target[label]);
  function assign(target, field, label) {
    if (!matches(target, field, label)) return false;
    count++;
    if (to) {
      target[field] = to.id;
      if (label) target[label] = to.name;
    }
    return true;
  }

  if (row.archived || row.completedAt || row.cancelledAt || row.scrappedAt)
    return 0;
  switch (kind) {
    case "items":
      assign(row, "buyerId");
      break;
    case "orders":
      if (["ordered", "partial", "draft"].includes(row.status))
        assign(row, "buyerId", "buyer");
      break;
    case "manufacturingOwner":
      assign(row, "personId");
      break;
    case "workOrder":
      assign(row, "manufacturingOwnerId");
      for (const op of row.operations) {
        if (
          op.progress?.stage !== "completed" &&
          assign(op, "assigneeId", "assignee") &&
          to &&
          to.id !== from.id
        )
          delete op.workStatus;
      }
      break;
    case "templates":
    case "batches": {
      const moving = row.transit && row.steps[row.index];
      if (
        moving &&
        matches(moving, "ownerId", "owner") &&
        to &&
        from.id !== to.id
      )
        throw new TeamError(
          409,
          "Confirm the current trip before transferring this driver's duties.",
        );
      for (const step of row.steps.slice(row.index ?? 0)) {
        if (!assign(step, "ownerId", "owner") || !to) continue;
        // Update generated descriptions, never notes, addresses or events.
        for (const name of [from.name, ...(from.aliases || [])]) {
          if (step === moving) {
            const suffix =
              step.kind === "deliver" ? " · Outbound" : " · Returning";
            if (row.location === "With " + name + suffix)
              row.location = "With " + to.name + suffix;
            if (row.paperwork === "With " + name)
              row.paperwork = "With " + to.name;
          }
          if (step.kind === "paper" && row.paperwork === name + " · Purchasing")
            row.paperwork = to.name + " · Purchasing";
        }
      }
      break;
    }
  }
  return count;
}

// Group small rows to avoid a query per responsibility. Keeping each payload
// as an encoded string also avoids rewriting the inventory JSON with SQLite.
function updates(db, table, ownerId, rows) {
  const writes = [];
  let chunk = [],
    size = 0;
  function flush() {
    writes.push(
      db
        .prepare(
          `UPDATE ${table} AS target
      SET payload=json_extract(changed.value,'$[2]')
      FROM json_each(?) changed
      WHERE target.owner_id=? AND target.kind=json_extract(changed.value,'$[0]')
      AND target.id=json_extract(changed.value,'$[1]')`,
        )
        .bind(JSON.stringify(chunk), ownerId),
    );
    chunk = [];
    size = 0;
  }
  for (const row of rows) {
    const bytes = new TextEncoder().encode(JSON.stringify(row)).length;
    if (chunk.length && size + bytes > 500000) flush();
    chunk.push(row);
    size += bytes;
  }
  if (chunk.length) flush();
  return writes;
}

export async function inventoryDuties(db, ownerId, from, to) {
  const plan = { count: 0, writes: [], guards: [] };
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('inventory_heads','inventory_routes')",
    )
    .all();
  const tables = new Set(results.map((row) => row.name));
  if (!tables.has("inventory_heads")) {
    plan.guards.push({
      sql: "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_heads')",
      values: [],
    });
    return plan;
  }
  // Older ledgers create this table on first use. If that happens between
  // the schema check and the revision read, retry with those rows included.
  if (!tables.has("inventory_routes"))
    plan.guards.push({
      sql: "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_routes')",
      values: [],
    });

  const [heads, records, routes] = await db.batch([
    db
      .prepare("SELECT revision FROM inventory_heads WHERE owner_id=?")
      .bind(ownerId),
    db
      .prepare(
        `SELECT kind,id,payload FROM inventory_records WHERE owner_id=?
      AND (kind='items' OR (kind='orders' AND json_extract(payload,'$.status') IN ('draft','ordered','partial')))`,
      )
      .bind(ownerId),
    ...(tables.has("inventory_routes")
      ? [
          db
            .prepare(
              `SELECT kind,id,payload FROM inventory_routes WHERE owner_id=?
      AND coalesce(json_extract(payload,'$.recordType'),'') IN ('','manufacturingOwner','workOrder')
      AND coalesce(json_extract(payload,'$.completedAt'),'')=''
      AND coalesce(json_extract(payload,'$.cancelledAt'),'')=''`,
            )
            .bind(ownerId),
        ]
      : []),
  ]);
  const head = heads.results[0];
  if (!head) {
    plan.guards.push({
      sql: "NOT EXISTS(SELECT 1 FROM inventory_heads WHERE owner_id=?)",
      values: [ownerId],
    });
    return plan;
  }
  plan.guards.push({
    sql: "EXISTS(SELECT 1 FROM inventory_heads WHERE owner_id=? AND revision=?)",
    values: [ownerId, head.revision],
  });
  const changed = [[], []],
    buyers = new Set();
  for (const [index, rows] of [
    records.results,
    routes?.results || [],
  ].entries()) {
    for (const { kind, id, payload } of rows) {
      const row = JSON.parse(payload);
      const count = updateDuties(row.recordType || kind, row, from, to);
      plan.count += count;
      if (!to) continue;
      if (kind === "orders" && count) buyers.add(id);
      const updateLabel =
        kind === "batches" &&
        buyers.has(row.orderId) &&
        !row.completedAt &&
        !row.cancelledAt &&
        !row.scrappedAt &&
        row.paperwork?.startsWith("PO with ");
      if (!count && !updateLabel) continue;
      if (updateLabel) row.paperwork = "PO with " + to.name;
      const updated = JSON.stringify(row);
      if (updated !== payload) changed[index].push([kind, id, updated]);
    }
  }
  if (to && plan.count) {
    plan.writes.push(
      ...updates(db, "inventory_records", ownerId, changed[0]),
      ...updates(db, "inventory_routes", ownerId, changed[1]),
      db
        .prepare(
          "UPDATE inventory_heads SET revision=? WHERE owner_id=? AND revision=?",
        )
        .bind(crypto.randomUUID(), ownerId, head.revision),
    );
  }
  return plan;
}
