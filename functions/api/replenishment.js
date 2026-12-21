// New demand activates replenishment for the affected stock only. Existing
// minimums alone must never launch a shop-wide run on deployment.
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { resolveCompanyPart } from "./company-parts.js";
import { ownedProject } from "./project-state.js";
import { releaseForDemand } from "./work-orders.js";
import { changeMaterials } from "./work-materials.js";
import {
  inventoryPosition,
  replenishmentQuantity,
} from "../../assets/work-order-stock.js";
import { sameStockSource } from "../../assets/inventory-client.js";
import { stockLocations, locationKey } from "../../assets/stock-locations.js";

const units = (n) => Math.round(n * 10000);
const blocked = (message, status = 409) => {
  throw Object.assign(Error(message), { status });
};
const findStock = (data, id) =>
  data.items.find((i) => i.id === id && !i.archived);
function put(rows, key, value) {
  const prior = rows.find((row) => row[key] === value[key]);
  if (prior) Object.assign(prior, value);
  else rows.push({ id: crypto.randomUUID(), ...value });
}

export async function changeProductionSettings(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions,
) {
  if (!identity.admin) blocked("Owner sign-in required.", 403);
  const { action, personId, partId, stockId, materialStockId, perPiece } =
    command;
  const stamp = { updatedAt: now, by: team.actorName };
  if (action === "setManufacturingOwner") {
    if (
      personId !== "" &&
      !team.people.some((p) => p.id === personId && !p.archived)
    )
      blocked("Choose an active manufacturing owner.", 400);
    if (command.productId !== undefined) {
      const { productId, expectedProductRevision } = command;
      if (
        partId !== undefined ||
        !personId ||
        typeof productId !== "string" ||
        !productId.trim() ||
        productId.length > 180 ||
        !Number.isSafeInteger(expectedProductRevision) ||
        expectedProductRevision < 1
      )
        blocked(
          "Choose a Workshop product and an active manufacturing owner.",
          400,
        );
      if (
        !(await projectEngineSchemaReady(db)) ||
        !(
          await db.prepare("PRAGMA table_info(workshop_products)").all()
        ).results.some((c) => c.name === "library_project_id")
      )
        blocked("Reopen Parts to load the Workshop listing.");
      put(state.manufacturingOwners, "productId", {
        recordType: "manufacturingOwner",
        productId,
        personId,
        ...stamp,
      });
      return { productId };
    }
    if (typeof partId !== "string" || !/^[a-f0-9]{32}$/.test(partId))
      blocked("Choose a company part.", 400);
    if (
      !personId &&
      state.manufacturingOwners.some(
        (entry) => entry.partId === partId && entry.personId,
      )
    )
      blocked(
        "Choose a replacement manufacturing owner to transfer this responsibility.",
        400,
      );
    const source = await resolveCompanyPart(db, identity.ownerId, partId);
    const project = await ownedProject(db, source.projectId, identity.ownerId);
    revisions.set(project.id, project.revision);
    put(state.manufacturingOwners, "partId", {
      recordType: "manufacturingOwner",
      partId,
      personId,
      ...stamp,
    });
    return { partId };
  }
  if (action === "recheckReplenishment") return {};
  const product = findStock(state, stockId),
    material = findStock(state, materialStockId);
  if (!product?.partId)
    blocked("Choose a stock item linked to a company part.");
  if (personId !== undefined)
    await changeProductionSettings(
      db,
      identity,
      state,
      { action: "setManufacturingOwner", partId: product.partId, personId },
      team,
      now,
      revisions,
    );
  if (materialStockId !== "") {
    if (
      !material ||
      material.id === stockId ||
      material.partId === product.partId ||
      sameStockSource(material, product, state.stockAliases, state.partAliases)
    )
      blocked("Choose a different, active material stock item.", 400);
    if (
      !Number.isFinite(perPiece) ||
      perPiece <= 0 ||
      perPiece > 1e9 ||
      units(perPiece) / 10000 !== perPiece
    )
      blocked(
        "Use a positive material quantity with up to four decimal places.",
        400,
      );
  }
  put(state.reorderMaterials, "stockId", {
    recordType: "reorderMaterial",
    stockId,
    materialStockId,
    perPiece: materialStockId ? perPiece : 0,
    unit: materialStockId ? material.unit : "",
    ...stamp,
  });
  return { stockId };
}

// Preview the full lot against one bin. The reservation is across all bins;
// the worker confirms the actual stock issue before the first handoff.
function materialFor(state, item, lot) {
  const rule = state.reorderMaterials.find((r) => r.stockId === item.id);
  if (!rule?.materialStockId) return null;
  const material = findStock(state, rule.materialStockId);
  if (!material || rule.unit !== material.unit)
    blocked("Review the reorder material and unit.");
  // Use fixed-point multiplication even when intermediate units exceed
  // Number.MAX_SAFE_INTEGER. The final amount must fit the stock ledger.
  const total = BigInt(units(rule.perPiece)) * BigInt(units(lot));
  if (total % 10000n || total <= 0n || total > 100000000000000000n)
    blocked("Review the material quantity for this batch.");
  const quantity = Number(total / 10000n) / 10000;
  if (
    material.unit.trim().toLowerCase() === "pcs" &&
    !Number.isInteger(quantity)
  )
    blocked("The material requirement must be a whole number of pieces.");
  if (units(inventoryPosition(state, material).available) < units(quantity))
    blocked(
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
      !order.autoRelease ||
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
    blocked("Consolidate " + material.name + " in one bin for this batch.");
  return {
    stockId: material.id,
    quantity,
    name: material.name,
    location: bin.location,
  };
}

async function releaseLot(
  db,
  identity,
  state,
  stock,
  person,
  team,
  now,
  revisions,
  previous,
) {
  const material = materialFor(state, stock, stock.reorderQty);
  // Do not retain staged mutations or project guards for a blocked release.
  const candidate = { ...state, workOrders: [...state.workOrders] };
  const guards = new Map(revisions);
  let order;
  if (previous) {
    // Lots of the same part in this transaction share the guarded, approved
    // routing. Each still needs its own operations and material reservations.
    order = structuredClone(previous);
    order.id = crypto.randomUUID();
    order.number = "WO-" + (1001 + state.workOrders.length);
    for (const op of order.operations) op.id = crypto.randomUUID();
    delete order.materials;
    delete order.materialHistory;
    candidate.workOrders.push(order);
  } else {
    await releaseForDemand(
      db,
      identity,
      candidate,
      stock,
      person,
      team,
      now,
      guards,
    );
    order = candidate.workOrders.at(-1);
  }
  if (material) {
    changeMaterials(
      candidate,
      {
        kind: "reserve",
        workOrderId: order.id,
        stockId: material.stockId,
        quantity: material.quantity,
      },
      team,
      now,
    );
    Object.assign(order.materials[0], {
      name: material.name,
      location: material.location,
    });
  }
  state.workOrders.push(order);
  for (const [k, v] of guards) revisions.set(k, v);
  return order;
}

export async function reconcileDemand(
  db,
  identity,
  state,
  command,
  result,
  now,
  revisions,
  before = new Map(),
) {
  if (
    !state.customerOrders.length &&
    !state.manufacturingOwners.length &&
    !state.replenishment.length
  )
    return;
  const { action } = command;
  const team = { ...identity.directory, actorName: "Automatic replenishment" };
  const targets = new Set(
    state.replenishment.filter((r) => r.quantity > 0).map((r) => r.stockId),
  );
  if (action === "recordCustomerOrder") targets.add(result.stockId);
  // Material requirements and stock issues can create demand without a
  // customer order. Respect deliberate cancellations and existing releases.
  if (
    action !== "cancel" &&
    action !== "cancelWorkOrder" &&
    state.manufacturingOwners.length
  ) {
    for (const item of state.items) {
      if (!item.reorderQty || item.archived || !before.has(item.id)) continue;
      if (before.get(item.id) > inventoryPosition(state, item).projected)
        targets.add(item.id);
    }
  }
  if (action === "saveItem" || action === "recheckReplenishment") {
    const stockId = action === "saveItem" ? result.itemId : command.stockId;
    if (
      stockId &&
      state.customerOrders.some(
        (row) =>
          row.stockId === stockId &&
          units(row.quantity) > units(row.fulfilled) + units(row.cancelled),
      )
    )
      targets.add(stockId);
  }
  // A short final receipt can return projected stock to the threshold.
  const completed = state.workOrders.find(
    (j) => j.id === command.workOrderId && j.completedAt === now,
  );
  if (
    completed?.stockId &&
    state.customerOrders.some(
      (r) => r.stockId === completed.stockId && r.quantity > r.cancelled,
    )
  )
    targets.add(completed.stockId);
  const ids = [];
  for (const stockId of targets) {
    const stock = findStock(state, stockId);
    const outstanding = () => {
      if (
        !stock?.reorderQty ||
        !stock.partId ||
        !stock.itemId ||
        !stock.projectId
      )
        return 0;
      return replenishmentQuantity(
        stock,
        inventoryPosition(state, stock).projected,
      );
    };
    let previous,
      reason = "";
    const owner = state.manufacturingOwners.find(
      (r) => !!stock?.partId && r.partId === stock.partId,
    );
    const person = team.people?.find(
      (p) => p.id === owner?.personId && !p.archived,
    );
    // Do not issue an unbounded number of writes for an oversized imported lot.
    while (outstanding()) {
      if (!person) {
        reason = "Choose an active manufacturing owner in Parts.";
        break;
      }
      if (ids.length >= 12) {
        reason = "Additional lots queued. Recheck after the current releases.";
        break;
      }
      try {
        previous = await releaseLot(
          db,
          identity,
          state,
          stock,
          person,
          team,
          now,
          revisions,
          previous,
        );
        ids.push(previous.id);
      } catch (error) {
        if (![400, 404, 409].includes(error.status)) throw error;
        reason = error.message;
        break;
      }
    }
    const quantity = outstanding();
    if (quantity || state.replenishment.some((row) => row.stockId === stockId))
      put(state.replenishment, "stockId", {
        recordType: "replenishment",
        stockId,
        quantity,
        reason,
      });
  }
  if (ids.length) result.releasedWorkOrderIds = ids;
}
