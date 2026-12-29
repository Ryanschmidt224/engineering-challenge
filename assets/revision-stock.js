import { revisionLetter } from "./project-presentation.js";
import { traceIssues } from "./trace-issues.js";
import { qualityHeld } from "./trace-quality.js";

export const scale = 10000;
export const units = (n) => Math.round((n ?? 0) * scale);

// A released identity is stronger than its display letter. A parent
// assembly can still require A after the shop starts making B. Orders
// entered without a design requirement keep their ordinary FIFO rules.
export function matchesRelease(line, job) {
  if (line.releaseId) return line.releaseId === job.releaseId;
  if (line.level != null)
    return (
      !job.releaseId && line.level === (job.releaseLevel ?? job.draftLevel)
    );
  if (line.partRevision)
    return (
      !job.releaseId && line.partRevision === revisionLetter(job.draftLevel)
    );
  return true;
}

const key = (s) => s.normalize("NFKC").trim().toLowerCase();

// Track only SKUs with actual traceable output. A withheld or incompatible
// unit is still physically present and cannot count as an outside receipt.
export function releasedStock(state) {
  const pools = new Map();
  for (const job of state.workOrders || []) {
    if (!job.stockId || !job.completedAt || !job.trace || !job.good) continue;
    if (!pools.has(job.stockId))
      pools.set(job.stockId, { sources: [], held: 0 });
    pools.get(job.stockId).sources.push({ job });
  }
  if (!pools.size) return pools;
  const stock = new Map((state.items || []).map((item) => [item.id, item]));
  const spent = new Map(),
    taken = new Map();
  for (const row of traceIssues(state)) {
    const source = row.sourceWorkOrderId;
    if (!source) continue;
    spent.set(source, (spent.get(source) || 0) + units(row.quantity));
    if (!row.serials?.length) continue;
    if (!taken.has(source)) taken.set(source, new Set());
    for (const serial of row.serials) taken.get(source).add(key(serial));
  }
  for (const [id, pool] of pools) {
    const onHand = units(stock.get(id)?.onHand);
    let outside = onHand;
    for (const source of pool.sources) {
      const { job } = source;
      const left = Math.max(0, units(job.good) - (spent.get(job.id) || 0));
      outside -= left;
      const labels = job.trace.serials || [];
      const held = labels.length
        ? Math.min(
            left,
            units(
              labels.filter(
                (s) => !taken.get(job.id)?.has(key(s)) && qualityHeld(job, s),
              ).length,
            ),
          )
        : qualityHeld(job)
          ? left
          : 0;
      source.free = left - held;
      pool.held += held;
    }
    pool.outside = Math.max(0, outside);
    // A legacy quantity adjustment may have left more labels than pieces.
    // The shipment picker rejects this ambiguity until reconciled.
    if (outside < 0) {
      for (const source of pool.sources) source.free = 0;
      pool.held = onHand;
    }
  }
  return pools;
}

export function eligibleStock(pool, requested) {
  if (!pool) return Infinity;
  return pool.sources.reduce(
    (n, { job, free }) => n + (matchesRelease(requested, job) ? free : 0),
    pool.outside,
  );
}

// Consume the temporary pool in ledger order. This prevents two different
// B orders from counting the same B unit just because a spare A remains.
export function claimStock(pool, requested, quantity, linked = false) {
  if (!pool || !quantity) return quantity;
  let left = quantity;
  for (const source of pool.sources) {
    if (!matchesRelease(requested, source.job)) continue;
    if (linked && source.job.customerOrderId !== requested.id) continue;
    const take = Math.min(source.free, left);
    if (take) pool.recordClaim?.(requested, source.job, take);
    source.free -= take;
    left -= take;
    if (!left) break;
  }
  if (!linked && left) {
    const take = Math.min(left, pool.outside);
    if (take) pool.recordClaim?.(requested, null, take);
    pool.outside -= take;
    left -= take;
  }
  return quantity - left;
}
