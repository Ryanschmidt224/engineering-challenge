import {
  buildStockTotals,
  units,
  scale,
} from "../../assets/work-order-stock.js";
import { customerCoverage } from "../../assets/order-schedule.js";
import { progressSchedule } from "../../assets/order-progress-model.js";
import { quoteSnapshot } from "./quote.js";
import { resolveProductionStock } from "./inventory-source.js";
import { decorateWork } from "./work-holds.js";

export function displacedOrders(before, after) {
  const old = buildStockTotals(before),
    next = buildStockTotals(after);
  const coverage = customerCoverage(before, old.allocations);
  const affected = new Map();
  for (const plan of before.plannedOrders) {
    const prior = old.planAllocations.get(plan.id);
    const proposed = next.planAllocations.get(plan.id);
    if (!prior || !proposed) continue;
    for (const [stockId, quantity] of prior) {
      const lost = units(quantity) - units(proposed.get(stockId));
      if (lost <= 0) continue;
      const item = before.items.find((i) => i.id === stockId);
      for (const { customerOrderId } of coverage.get(plan.id) || []) {
        const lines = affected.get(customerOrderId) || [];
        lines.push(
          plan.number +
            " loses " +
            lost / scale +
            " " +
            (item?.unit || "pcs") +
            " of " +
            (item?.sku || item?.name || "material"),
        );
        affected.set(customerOrderId, lines);
      }
    }
  }
  return affected;
}

// Only price the affected schedules, and only if a soft allocation
// actually moved. The two runs must never share cached stock balances.
export async function reviewDisplacement(db, identity, before, after, now) {
  const changes = displacedOrders(before, after);
  if (!changes.size) return;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Phoenix",
  }).format(new Date(now));
  function projection(state) {
    const context = {};
    let loaded;
    return async (id) => {
      loaded ??= (async () => {
        await resolveProductionStock(db, identity.ownerId, state);
        await decorateWork(db, identity.ownerId, state);
      })();
      await loaded;
      const { tree } = await quoteSnapshot(
        db,
        identity,
        state,
        new URLSearchParams({ customerOrder: id }),
        undefined,
        context,
      );
      return progressSchedule(tree, today);
    };
  }
  const prior = projection(before),
    proposed = projection(structuredClone(after));
  const warnings = [];
  for (const [id, losses] of changes) {
    const sale = before.customerOrders.find((o) => o.id === id);
    let timing = "Recheck the delivery date.";
    // A stale design must not silence the allocation warning. Bound the
    // expensive date projections even when one plan covers many orders.
    if (warnings.length < 4) {
      try {
        const was = await prior(id),
          next = await proposed(id);
        if (next.date && was.date) {
          const delta = next.days - was.days;
          timing =
            "Ready " +
            was.date +
            " → " +
            next.date +
            (delta > 0
              ? " (" + delta + " workday" + (delta === 1 ? "" : "s") + " later)"
              : "") +
            ".";
          if (sale.dueDate && next.date > sale.dueDate)
            timing += " Past promise.";
        }
      } catch (e) {
        if (![400, 404, 409].includes(e.status)) throw e;
      }
    }
    warnings.push(
      sale.reference +
        (sale.quoteLineNo ? " line " + sale.quoteLineNo : "") +
        (sale.dueDate ? " · due " + sale.dueDate : "") +
        " · " +
        losses.join(", ") +
        ". " +
        timing,
    );
  }
  throw Object.assign(Error(warnings.join("\n")), {
    status: 409,
    scheduleWarning: true,
  });
}
