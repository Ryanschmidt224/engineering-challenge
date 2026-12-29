import { salesTree } from "./configured-sale.js";
import { finishDate, forecast, dueIn } from "./quote-model.js";
import { priceQuote } from "./sales-model.js";
import { replenishmentQuantity, units, scale } from "./work-order-stock.js";

const remaining = (total, used) => (units(total) - units(used)) / scale;

export function carryForward(balances, row, lineNumber) {
  const { item, used, arrivals, lot, short, lotFinish } = row;
  if (item.job) return;
  // The first line to need this SKU already covered earlier commitments.
  // Only untouched stock and the unused end of the receipt queue remain.
  const next = {
    available: remaining(item.available, used),
    backlog: 0,
    scheduled: item.scheduled,
  };
  if (row.scheduled) {
    next.scheduled = row.scheduled.slice(arrivals.length);
    const last = arrivals.at(-1);
    if (last && units(last.quantity) > units(last.used)) {
      // Splitting an inbound batch doesn't shorten the actual work order.
      // Keep its original completion day, even when only one piece remains.
      next.scheduled.unshift({
        ...last,
        quantity: remaining(last.quantity, last.used),
      });
    }
  }
  // A pack or minimum lot is proposed only after all receipts are used.
  // Its excess can serve another line on the lot date, never as stock now.
  if (units(lot) > units(short))
    next.scheduled = [
      {
        number: lineNumber
          ? "Surplus from line " + lineNumber
          : "Surplus from earlier orders",
        quantity: remaining(lot, short),
        day: lotFinish,
        reason: lotFinish === null ? "Lot date unconfirmed" : "",
      },
    ];
  balances.set(item.key, next);
}

// Conversion applies replenishment once per stock record, after all
// accepted lines reserve their pieces. Count shared parts of kits as well,
// without describing a later selected line's share as spare stock.
export function automaticBatches(estimates, stock) {
  const demand = new Map();
  for (const { tree, result } of estimates) {
    if (!tree) continue;
    const rows = tree.configured
      ? result.top.inputs
      : [{ row: result.top, need: result.top.need }];
    for (const {
      row: { item },
      need,
    } of rows) {
      if (!item.reorderQty || item.purchase) continue;
      demand.set(item.stockId, (demand.get(item.stockId) || 0) + units(need));
    }
  }
  const batches = [];
  for (const item of stock) {
    if (!demand.has(item.id)) continue;
    const projected = (units(item.projected) - demand.get(item.id)) / scale;
    const quantity = replenishmentQuantity(item, projected);
    if (quantity > 0)
      batches.push({
        item,
        quantity,
        shortage: Math.max(0, -projected),
        surplus: Math.min(quantity, remaining(quantity, -projected)),
      });
  }
  return batches;
}

function serviceEstimate(line, date, wait = 0) {
  const days =
    Number.isInteger(line.leadDays) && line.leadDays >= 0 && wait !== null
      ? wait + line.leadDays
      : null;
  // Standalone work has no bin, so "ready now" must be explicit. Missing
  // time stays unconfirmed just like a missing operation on a physical part.
  const result = {
    days,
    date: finishDate(date, days),
    top: { used: 0, lot: 0 },
    fees: 0,
    unpriced: 0,
  };
  return { result, price: priceQuote(line, 0), choices: [] };
}

export function forecastLines(
  lines,
  trees,
  date,
  compare = false,
  confirmed = [],
) {
  const balances = new Map();
  // Customer orders reserve finished stock before production can claim it
  // for a BOM. If a customer buys a kit and a spare part in that kit, protect
  // the spare even when the kit is the first line on the quote.
  const claims = lines.map((line, i) => {
    if (line.kind === "service") return;
    const tree = salesTree(line, trees);
    if (!tree) throw Error("Check inventory for line " + (i + 1) + ".");
    // A configured order reserves its selected components directly.
    // Protect those bins in customer line order, including when another
    // quoted assembly needs the same stock deeper in its own BOM.
    const demand = tree.configured ? tree.children : [{ item: tree, per: 1 }];
    const holds = demand.map(({ item, per }) => {
      const free = balances.get(item.key)?.available ?? item.available ?? 0;
      const reserved = Math.min(free, line.quantity * per);
      balances.set(item.key, { available: remaining(free, reserved) });
      return { key: item.key, reserved };
    });
    return { tree, holds };
  });
  const dates = new Map();
  return lines.map((line, i) => {
    if (line.kind === "service") {
      if (!line.requiresLine) return serviceEstimate(line, date);
      // Selection can be sparse. Line 3 still follows line 2 if the buyer
      // declined line 1. A previously confirmed order keeps its own promise.
      let wait = dates.get(line.requiresLine);
      if (wait === undefined) {
        const prior = confirmed.find(
          (o) =>
            o.quoteLineNo === line.requiresLine &&
            !o.serviceOnly &&
            !o.cancelled,
        );
        if (!prior)
          throw Error(
            "Select the equipment on line " +
              line.requiresLine +
              " before approving this service.",
          );
        wait =
          prior.fulfilled === prior.quantity || prior.dueDate <= date
            ? 0
            : dueIn(date, prior.dueDate);
      }
      return serviceEstimate(line, date, wait);
    }
    const { tree, holds } = claims[i];
    for (const { key, reserved } of holds) {
      const balance = balances.get(key);
      balance.available = (units(balance.available) + units(reserved)) / scale;
    }
    function option(priority) {
      const result = forecast(tree, line.quantity, priority, date, balances);
      return { priority, result, price: priceQuote(line, result.fees) };
    }
    // Compare against the same remaining stock. Only the selected option
    // can consume inventory or supply a later line with an excess lot.
    const choices = compare
      ? ["standard", "p2", "p1", "filler"].map(option)
      : [];
    const selected =
      choices.find((o) => o.priority === line.priority) ??
      option(line.priority);
    dates.set(line.lineNo ?? i + 1, selected.result.days);
    for (const row of selected.result.list)
      carryForward(balances, row, line.lineNo ?? i + 1);
    return { ...selected, choices, tree };
  });
}
