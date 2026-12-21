import { sameStockSource } from "../../assets/inventory-client.js";
import { locationKey, stockLocations } from "../../assets/stock-locations.js";
import { applyInventory } from "./inventory-model.js";

const scale = 10000;
const units = (n) => Math.round(n * scale);
const closed = (job) => job.cancelledAt || job.completedAt || job.scrappedAt;

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}

function amount(value, unit, allowZero) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (!allowZero && value === 0) ||
    value > 1e9 ||
    units(value) / scale !== value
  )
    fail(
      "Use a quantity up to 1,000,000,000 with at most four decimal places.",
      400,
    );
  if (
    unit.normalize("NFKC").trim().toLowerCase() === "pcs" &&
    !Number.isInteger(value)
  )
    fail("Use a whole number of pieces.", 400);
  return units(value);
}

function record(job, line, kind, quantity, team, now, details) {
  (job.materialHistory ??= []).push({
    at: now,
    by: team.actorName,
    stockId: line.stockId,
    unit: line.unit,
    kind,
    quantity,
    ...details,
  });
  job.updatedAt = now;
}

// Reservations cover the stock item across its locations. Select the
// physical bin only when material actually leaves stock.
function issue(state, job, item, command, team, now) {
  const current = job.operations?.find(
    (op) => op.progress?.stage !== "completed",
  );
  const hold = job.revisionHold;
  if (
    current?.reviewHold ||
    (hold?.blocked &&
      (!hold.affectedIds || hold.affectedIds.includes(current?.id))) ||
    ["stop", "rework"].includes(job.revisionDecisions?.at(-1)?.decision)
  )
    fail("Resolve the production hold before consuming material.");
  const target =
    command.location === undefined ? item.location || "" : command.location;
  if (
    typeof target !== "string" ||
    target.length > 180 ||
    /[\x00-\x1f\x7f]/.test(target)
  )
    fail("Choose a valid stock location.", 400);
  const bin = stockLocations(item).find(
    (row) => locationKey(row.location) === locationKey(target),
  );
  if (!bin || units(bin.quantity) < units(command.quantity))
    fail("Not enough material at the selected location.");
  applyInventory(
    state,
    {
      action: "adjust",
      itemId: item.id,
      delta: -command.quantity,
      reason: "Material issued · " + job.number,
    },
    team,
    now,
  );
  const movement = state.movements.at(-1);
  Object.assign(movement, {
    workOrderId: job.id,
    workOrderNumber: job.number,
    location: bin.location,
  });
  return { movementId: movement.id, location: bin.location };
}

export function changeMaterials(state, command, team, now) {
  const { workOrderId, stockId, kind, quantity } = command;
  if (!["require", "reserve", "release", "consume"].includes(kind))
    fail("Choose a material action.", 400);
  const job = state.workOrders.find((row) => row.id === workOrderId);
  if (!job || closed(job)) fail("Choose an open work order.");
  const item = state.items.find((row) => row.id === stockId);
  if (!item || item.archived) fail("Choose an active stock item.");
  if (
    job.stockId === item.id ||
    (job.partId && item.partId === job.partId) ||
    sameStockSource(item, job, state.stockAliases, state.partAliases)
  )
    fail("The order's finished part cannot be its own material.");
  const change = amount(quantity, item.unit, kind === "require");
  const existing = job.materials?.find((row) => row.stockId === stockId);
  if (!existing && !(kind === "reserve" || (kind === "require" && change)))
    fail("Set the material requirement first.");
  if (existing && existing.unit !== item.unit)
    fail("The material unit changed. Refresh the work order.");
  const line = existing || {
    stockId,
    unit: item.unit,
    required: quantity,
    reserved: 0,
    consumed: 0,
  };
  const reserved = units(line.reserved),
    consumed = units(line.consumed);
  let details;
  if (kind === "require") {
    if (change < consumed + reserved)
      fail(
        "Keep the material already used and release any excess reservation first.",
      );
    line.required = quantity;
  } else if (kind === "reserve") {
    if (reserved + consumed + change > units(line.required))
      fail("Increase the material requirement before reserving more.");
    let available = units(item.onHand);
    for (const order of state.workOrders) {
      if (closed(order)) continue;
      const other = order.materials?.find((row) => row.stockId === stockId);
      if (other) available -= units(other.reserved);
    }
    if (change > available) fail("Not enough unreserved stock for this order.");
    line.reserved = (reserved + change) / scale;
  } else {
    if (change > reserved)
      fail("Use at most the quantity reserved for this work order.");
    if (kind === "consume") {
      details = issue(state, job, item, command, team, now);
      line.consumed = (consumed + change) / scale;
    }
    line.reserved = (reserved - change) / scale;
  }
  if (!existing) (job.materials ??= []).push(line);
  if (!line.required)
    job.materials = job.materials.filter((row) => row !== line);
  record(job, line, kind, quantity, team, now, details);
  return { workOrderId, stockId };
}

// Apply after every command, including a task-only completion. Closing a job
// releases only its unused reservation. Material already issued stays issued.
export function reconcileMaterials(state, command, team, now) {
  if (!state.workOrders.some((job) => job.materials?.length)) return;
  const items = new Map(state.items.map((item) => [item.id, item]));
  const reserved = new Map();
  for (const job of state.workOrders) {
    for (const line of job.materials || []) {
      if (closed(job)) {
        if (line.reserved) {
          record(job, line, "release", line.reserved, team, now, {
            automatic: true,
          });
          line.reserved = 0;
        }
        continue;
      }
      if (line.required === line.consumed && !line.reserved) continue;
      const item = items.get(line.stockId);
      if (!item || item.archived || item.unit !== line.unit)
        fail(
          "Resolve outstanding work order requirements before archiving material or changing its unit.",
        );
      const total = (reserved.get(item.id) || 0) + units(line.reserved);
      if (total > units(item.onHand))
        fail("Release work order reservations before removing this stock.");
      reserved.set(item.id, total);
    }
  }
}
