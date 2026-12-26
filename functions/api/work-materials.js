import { sameStockSource } from "../../assets/inventory-client.js";
import { locationKey, stockLocations } from "../../assets/stock-locations.js";
import {
  units,
  scale,
  closed,
  materialPosition,
  inventoryPosition,
} from "../../assets/work-order-stock.js";
import { recordIssue } from "./assembly-trace.js";
import { adjust } from "./inventory-model.js";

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

export function materialBin(state, material, quantity) {
  if (units(inventoryPosition(state, material).available) < units(quantity))
    fail(
      "Waiting for " +
        quantity +
        " " +
        material.unit +
        " of " +
        material.name +
        ".",
    );
  // Keep two open batches from being directed to the same depleted bin.
  const allocated = new Map();
  for (const order of state.workOrders) {
    if (
      (!order.autoRelease && !order.assembly && !order.plannedMaterial) ||
      order.completedAt ||
      order.cancelledAt ||
      order.scrappedAt
    )
      continue;
    for (const line of order.materials || []) {
      if (line.stockId !== material.id || !line.reserved) continue;
      const key = locationKey(line.location ?? material.location ?? "");
      allocated.set(key, (allocated.get(key) || 0) + units(line.reserved));
    }
  }
  const bin = stockLocations(material).find(
    (b) =>
      units(b.quantity) - (allocated.get(locationKey(b.location)) || 0) >=
      units(quantity),
  );
  if (!bin)
    fail("Consolidate " + material.name + " in one bin for this batch.");
  return bin;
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
  adjust(
    state,
    {
      action: "adjust",
      itemId: item.id,
      delta: -command.quantity,
      reason: "Material issued · " + job.number,
    },
    team,
    now,
    true,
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
  // The released input and bin must match what the operator is asked to
  // issue. Never reduce that requirement to bypass material readiness.
  if (job.plannedMaterial && kind !== "consume")
    fail(
      "The planned material is fixed. Cancel and release a new work order to change it.",
    );
  if (job.assembly && kind !== "consume") {
    // Initial reservation is internal. Never let an editor replace an
    // issued revision, reduce the BOM or substitute unrelated stock.
    const component = job.assembly.components.find(
      (row) => row.stockId === stockId,
    );
    if (
      existing ||
      kind !== "reserve" ||
      !component ||
      component.required !== quantity
    )
      fail(
        "The assembly BOM is fixed. Cancel and release a new work order to change it.",
      );
  }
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
    if (change > units(materialPosition(line).unreserved))
      fail("Increase the material requirement before reserving more.");
    const available = units(inventoryPosition(state, item).available);
    if (change > available) fail("Not enough unreserved stock for this order.");
    line.reserved = (reserved + change) / scale;
  } else {
    if (change > reserved)
      fail("Use at most the quantity reserved for this work order.");
    if (kind === "consume") {
      const evidence = job.assembly
        ? recordIssue(state, job, line, command, team, now)
        : {};
      details = { ...issue(state, job, item, command, team, now), ...evidence };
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
