// The plan is a read-only snapshot. Group project pins, stock and committed
// work by physical source and unit. Never merge a similar name or SKU.
import { stockProduct } from "../../assets/inventory-client.js";
import {
  units,
  scale,
  buildStockTotals,
  closed,
  targetAt,
} from "../../assets/work-order-stock.js";

const sourceKey = (state, row) => {
  const product = stockProduct(row, state.stockAliases);
  const part =
    row.partId || state.partAliases?.[row.projectId + "/" + row.itemId];
  const unit = row.unit.normalize("NFKC").trim().toLowerCase();
  if (product) return JSON.stringify([unit, "product", product]);
  if (part) return JSON.stringify([unit, "part", part]);
  if (row.projectId && row.itemId)
    return JSON.stringify([unit, "placement", row.projectId, row.itemId]);
  return JSON.stringify([unit, "manual", row.id]);
};

// Round stock needs up once after combining the BOM. A tiny positive
// demand must remain visible, while 0.1 + 0.2 should stay exactly 0.3.
export function demandUnits(quantity) {
  const value = quantity * scale;
  const rounded = Math.round(value);
  return rounded && Math.abs(rounded - value) <= Number.EPSILON * value * 8
    ? rounded
    : Math.ceil(value);
}

export function supplyPlan(state, demand) {
  const groups = new Map();
  const byStock = new Map();
  const policies = new Map();
  const totals = buildStockTotals(state);
  function group(row) {
    const key = sourceKey(state, row);
    if (!groups.has(key))
      groups.set(key, {
        stockId: "",
        sku: row.sku,
        name: row.name,
        unit: row.unit,
        made: row.made ?? false,
        projects: [],
        jobs: [],
        projectDemand: 0,
        committed: 0,
        required: 0,
        onHand: 0,
        onOrder: 0,
        inProduction: 0,
        planned: 0,
        softReserved: 0,
        reserved: 0,
        draftQty: 0,
      });
    return groups.get(key);
  }
  for (const item of state.items) {
    if (item.archived) continue;
    const row = group(item);
    if (row.stockId) row.multiple = true;
    else row.stockId = item.id;
    byStock.set(item.id, row);
    policies.set(item.id, item);
    row.onHand += units(item.onHand);
    row.committed +=
      units(item.committed) + (totals.customerDemand.get(item.id) ?? 0);
    row.onOrder += totals.incoming.get(item.id) ?? 0;
    row.inProduction += totals.producing.get(item.id) ?? 0;
    row.planned += totals.planned.get(item.id) ?? 0;
    row.softReserved += totals.softReserved.get(item.id) ?? 0;
    row.draftQty += totals.drafts.get(item.id) ?? 0;
    row.required += totals.required.get(item.id) ?? 0;
    row.reserved += totals.reserved.get(item.id) ?? 0;
  }
  for (const project of demand) {
    if (!(project.quantity > 0)) continue;
    const row = group(project);
    if (!row.stockId && !row.projects.length) row.made = project.made;
    if (row.made !== project.made) row.made = null;
    row.projectDemand += project.quantity;
    row.projects.push(project);
  }
  const plans = (state.plannedOrders || []).filter((p) => !p.releasedAt);
  for (const job of [...(state.workOrders ?? []), ...plans]) {
    if (closed(job)) continue;
    const planned = totals.planAllocations.has(job.id);
    for (const line of job.materials ?? []) {
      const quantity = units(line.required) - units(line.consumed);
      if (quantity <= 0) continue;
      byStock.get(line.stockId)?.jobs.push({
        number: job.number || "Planned build",
        workOrderId: job.id,
        quantity: quantity / scale,
        reserved: line.reserved,
        ...(planned && { planned: true }),
        projectId: job.projectId,
        projectName: job.projectName,
        projectNumber: job.projectNumber,
      });
    }
  }
  const result = [];
  for (const row of groups.values()) {
    row.projectDemand = demandUnits(row.projectDemand);
    row.available = row.onHand - row.reserved;
    const net =
      row.projectDemand +
      row.required +
      row.committed -
      row.onHand -
      row.inProduction -
      row.planned;
    const policy = !row.multiple && policies.get(row.stockId);
    row.target = targetAt(policy, (row.onOrder - net) / scale);
    row.targetNoPurchasing = targetAt(policy, -net / scale);
    if (
      !row.projectDemand &&
      !row.committed &&
      !row.required &&
      !row.targetNoPurchasing
    )
      continue;
    row.shortage = Math.max(0, net + units(row.target) - row.onOrder);
    row.shortageNoPurchasing = Math.max(0, net + units(row.targetNoPurchasing));
    for (const key of [
      "onHand",
      "onOrder",
      "reserved",
      "required",
      "committed",
      "projectDemand",
      "available",
      "inProduction",
      "planned",
      "softReserved",
      "draftQty",
      "shortage",
      "shortageNoPurchasing",
    ])
      row[key] /= scale;
    result.push(row);
  }
  return result;
}
