import { linkedReceipts, orderStockLines } from "./order-schedule.js";
import { scale, units } from "./work-order-stock.js";

const key = (value) => value.normalize("NFKC").trim().toLowerCase();

// A sale and a component issue draw from the same finite set of labels.
// A subsequently cancelled or scrapped parent never puts issued pieces back.
export function* traceIssues(state, stockId) {
  for (const job of state.workOrders || [])
    for (const row of job.materialHistory || [])
      if (row.kind === "consume" && row.stockId === stockId) yield row;
  for (const sale of state.customerOrders || [])
    for (const event of sale.history || [])
      for (const row of event.tracePicks || [])
        if (row.stockId === stockId) yield row;
}

// The same calculation drives the picker and the authoritative ledger check.
// Include an explicit no-label choice only for the physical balance in excess
// of all remaining traced output, e.g. opening stock or outside purchases.
export function shipmentChoices(state, order, quantity) {
  const result = [];
  const linked = linkedReceipts(state);
  for (const line of orderStockLines(order)) {
    const { stockId } = line;
    const builds = (state.workOrders || []).filter(
      (job) =>
        job.stockId === stockId && job.completedAt && job.good && job.trace,
    );
    if (!builds.length) continue;
    const spent = new Map();
    const taken = new Set();
    for (const row of traceIssues(state, stockId)) {
      const id = row.sourceWorkOrderId;
      spent.set(id, (spent.get(id) || 0) + units(row.quantity));
      for (const serial of row.serials || []) taken.add(key(serial));
    }
    const item = state.items.find((row) => row.id === stockId);
    let other = units(item.onHand);
    const sources = [];
    for (const job of builds) {
      const available = units(job.good) - (spent.get(job.id) || 0);
      if (available <= 0) continue;
      other -= available;
      const owner = job.customerOrderId;
      const reservedKey = linked.has(owner) ? owner : owner + "/" + stockId;
      const held = Math.min(available, linked.get(reservedKey) || 0);
      linked.set(reservedKey, (linked.get(reservedKey) || 0) - held);
      const max = (available - (owner === order.id ? 0 : held)) / scale;
      if (!max) continue;
      sources.push({
        sourceWorkOrderId: job.id,
        number: job.number,
        lot: job.trace.lot,
        serials: job.trace.serials.filter((serial) => !taken.has(key(serial))),
        max,
      });
    }
    if (other > 0)
      sources.push({ sourceWorkOrderId: "", serials: [], max: other / scale });
    const required = line.per ? (units(line.per) * quantity) / scale : quantity;
    const all =
      sources.reduce((n, s) => n + units(s.max), 0) === units(required);
    // Only infer labels when the physical choice is unambiguous.
    for (const source of sources) {
      const count = all ? source.max : sources.length === 1 ? required : 0;
      source.initial =
        source.serials.length && source.serials.length !== count ? 0 : count;
    }
    result.push({ stockId, sku: item.sku, required, sources });
  }
  return result;
}
