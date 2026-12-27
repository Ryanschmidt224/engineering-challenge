import { rows } from "./project-state.js";
import { orderStockLines } from "../../assets/order-schedule.js";
import { closed } from "../../assets/work-order-stock.js";

// An assembly placement tells us where a part is used. Only the actual
// requirements of open jobs can tell us which builds are waiting for it.
export async function quoteImpacts(db, owner, state, tree, subject) {
  const parents = tree.partId
    ? await rows(
        db,
        `WITH RECURSIVE affected(partId) AS (
 SELECT ? UNION
 SELECT pk.part_id FROM affected a
 JOIN engine_part_keys k ON k.owner_id=? AND k.part_id=a.partId
 JOIN engine_occurrences o ON o.project_id=k.project_id AND o.item_id=k.item_id
 JOIN engine_occurrences p ON p.project_id=o.project_id AND p.id=o.parent_id
 JOIN engine_part_keys pk ON pk.project_id=p.project_id AND pk.item_id=p.item_id AND pk.owner_id=k.owner_id
 JOIN engine_projects pr ON pr.id=p.project_id AND pr.owner_id=k.owner_id
 WHERE o.removed_at IS NULL AND p.removed_at IS NULL AND pr.restore_job_id IS NULL AND o.quantity>0
 AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.project_id)
 )
 SELECT a.partId,min(i.part_number) AS sku,min(i.name) AS name FROM affected a
 JOIN engine_part_keys k ON k.part_id=a.partId AND k.owner_id=?
 JOIN engine_items i ON i.project_id=k.project_id AND i.id=k.item_id
 WHERE a.partId<>? GROUP BY a.partId ORDER BY sku`,
        tree.partId,
        owner,
        owner,
        tree.partId,
      )
    : [];
  // Tooling and prototype output is never available for a sale.
  const stocks = new Set(
    subject?.buildReason === "internal" ? [] : [tree.stockId].filter(Boolean),
  );
  const jobs = [];
  const pending = new Set(
    [...state.workOrders, ...state.plannedOrders].filter(
      (j) =>
        j !== subject &&
        !closed(j) &&
        !(j.recordType === "plannedWorkOrder" && j.releasedAt),
    ),
  );
  let added;
  do {
    added = false;
    for (const j of pending) {
      const material = j.materials?.find(
        (m) => stocks.has(m.stockId) && m.required > (m.consumed || 0),
      );
      if (!material) continue;
      pending.delete(j);
      jobs.push({
        number: j.number,
        id: j.id,
        planned: j.recordType === "plannedWorkOrder",
        name: j.partName,
        quantity: material.required - (material.consumed || 0),
        from: state.items.find((i) => i.id === material.stockId)?.sku,
        dueDate: j.dueDate,
        targetDate: j.targetDate,
      });
      if (j.stockId && !stocks.has(j.stockId)) {
        stocks.add(j.stockId);
        added = true;
      }
    }
  } while (added);
  const orders = state.customerOrders
    .flatMap(orderStockLines)
    .filter(
      (o) => stocks.has(o.stockId) && o.quantity > o.fulfilled + o.cancelled,
    )
    .map((o) => ({
      reference: o.reference,
      quantity: o.quantity - o.fulfilled - o.cancelled,
      dueDate: o.dueDate,
      sku: state.items.find((s) => s.id === o.stockId)?.sku,
    }));
  return { parents, jobs, orders };
}
