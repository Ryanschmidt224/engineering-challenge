import { canProduce, requireAccess } from "./inventory-access.js";
// New demand activates replenishment for the affected stock only. Existing
// minimums alone must never launch a shop-wide run on deployment.
import { customerCoverage, usesStock } from "../../assets/order-schedule.js";
import { scheduleWork } from "./work-schedule.js";
import { statement } from "./project-state.js";
import { assignManufacturingOwners } from "./inventory-owners.js";
import { releaseForDemand } from "./work-orders.js";
import { reserveAssembly } from "./assembly-bom.js";
import { changeMaterials, materialBin } from "./work-materials.js";
import {
  units,
  scale,
  inventoryPosition,
  buildStockTotals,
  reorderLot,
  replenishmentQuantity,
} from "../../assets/work-order-stock.js";
import { sameStockSource } from "../../assets/inventory-client.js";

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
  requireAccess(canProduce(identity, false) || canProduce(identity, true));
  const { action, personId, stockId, materialStockId, perPiece } = command;
  const stamp = { updatedAt: now, by: team.actorName };
  if (action === "setManufacturingOwner" || action === "setManufacturingOwners")
    return assignManufacturingOwners(
      db,
      identity.ownerId,
      state,
      command,
      team,
      stamp,
      revisions,
      identity,
    );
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
      await statement(
        db,
        `SELECT 1 FROM engine_part_keys k JOIN engine_items i
          ON i.project_id=k.project_id AND i.id=k.item_id
          WHERE k.owner_id=? AND k.part_id=? AND i.is_assembly=1 LIMIT 1`,
        identity.ownerId,
        product.partId,
      ).first()
    )
      blocked("Assembly work orders use the components on the BOM.");
    if (
      !Number.isFinite(perPiece) ||
      perPiece <= 0 ||
      perPiece > 1e9 ||
      units(perPiece) / scale !== perPiece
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
  if (total % BigInt(scale) || total <= 0n || total > 100000000000000000n)
    blocked("Review the material quantity for this batch.");
  const quantity = Number(total / BigInt(scale)) / scale;
  if (
    material.unit.trim().toLowerCase() === "pcs" &&
    !Number.isInteger(quantity)
  )
    blocked("The material requirement must be a whole number of pieces.");
  const bin = materialBin(state, material, quantity);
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
  const lot = reorderLot(stock, inventoryPosition(state, stock).projected);
  const material = materialFor(state, stock, lot);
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
    if (order.assembly) reserveAssembly(candidate, order, team, now);
  } else {
    await releaseForDemand(
      db,
      identity,
      candidate,
      { ...stock, reorderQty: lot },
      person,
      team,
      now,
      guards,
    );
    order = candidate.workOrders.at(-1);
  }
  if (material) {
    if (order.assembly)
      blocked(
        "Assembly components come from the BOM. Clear the reorder material first.",
      );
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
  features,
) {
  const solo = features?.team === false;
  if (
    !solo &&
    !state.customerOrders.length &&
    !state.manufacturingOwners.length &&
    !state.replenishment.length
  )
    return;
  const { action } = command;
  // Recording service work must not retry unrelated blocked stock runs.
  if (result.customerOrderId && !result.stockId && !result.stockIds?.length)
    return;
  const team = {
    ...identity.directory,
    actorName: "Automatic replenishment",
    features,
  };
  const targets = new Set(
    state.replenishment.filter((r) => r.quantity > 0).map((r) => r.stockId),
  );
  // A quote can add several lines for the same item. Replenish once,
  // after every order in the conversion has claimed its stock.
  if (action === "recordCustomerOrder" || action === "convertQuote")
    for (const id of result.stockIds ?? [result.stockId])
      if (id) targets.add(id);
  // Material requirements and stock issues can create demand without a
  // customer order. Respect deliberate cancellations and existing releases.
  if (
    action !== "cancel" &&
    action !== "cancelWorkOrder" &&
    (solo || state.manufacturingOwners.length)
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
      (state.customerOrders.some(
        (row) =>
          usesStock(row, stockId) &&
          units(row.quantity) > units(row.fulfilled) + units(row.cancelled),
      ) ||
        (action === "recheckReplenishment" &&
          findStock(state, stockId)?.targetStock))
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
      (r) => usesStock(r, completed.stockId) && r.quantity > r.cancelled,
    )
  )
    targets.add(completed.stockId);
  const ids = [];
  // A bulk transfer can unblock selected parts. Leave unrelated pending
  // work alone, including jobs waiting for a manual recheck.
  const selected =
    action === "setManufacturingOwners"
      ? new Set(command.targets.map((t) => t.partId).filter(Boolean))
      : null;
  for (const stockId of targets) {
    const stock = findStock(state, stockId);
    if (selected && !selected.has(stock?.partId)) continue;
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
      (p) =>
        p.id === (solo ? team.ownerPersonId : owner?.personId) && !p.archived,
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
        // Reservations can bring another make item to its reorder point.
        // The Set visits each stock record at most once in this transaction.
        for (const component of previous.assembly?.components || [])
          targets.add(component.stockId);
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
  if (ids.length) {
    result.releasedWorkOrderIds = ids;
    // A replenishment lot can cover several customers. Give it a hard
    // promise only when the coverage belongs to one accepted quote.
    // Apply links after cloning lots so extra stock stays uncommitted.
    if (state.customerOrders.some((o) => o.quoteId)) {
      const coverage = customerCoverage(
        state,
        buildStockTotals(state).allocations,
      );
      for (const job of state.workOrders.filter((j) => ids.includes(j.id))) {
        const covered = coverage.get(job.id);
        if (covered?.length !== 1) continue;
        const sale = state.customerOrders.find(
          (o) => o.id === covered[0].customerOrderId,
        );
        if (sale?.quoteId)
          scheduleWork(state, job, {
            buildReason: "customer",
            customerOrderId: sale.id,
            priority: sale.priority,
          });
      }
    }
  }
}
