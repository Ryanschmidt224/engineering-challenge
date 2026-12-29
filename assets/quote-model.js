import { operationLeadTime } from "./manufacturing/lead-time.js";
import {
  customerBuildQuantity,
  orderQuantity,
  units,
  scale,
} from "./work-order-stock.js";

const rounded = (n) => units(n) / scale;
const later = (a, b) => (a == null || b == null ? null : Math.max(a, b));
const dayMs = 86400000;

// Use civil dates throughout. Adding 24 hours to local midnight would skip
// or repeat a date as the shop moves in and out of daylight saving time.
export function finishDate(start, days) {
  if (days == null || days > 2000000) return "";
  const d = new Date(start + "T00:00:00Z");
  if (days > 0 && d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  const weeks = Math.floor(days / 5);
  if (weeks && d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() - 2);
  d.setUTCDate(d.getUTCDate() + 7 * weeks);
  for (let i = days % 5; i > 0;) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (![0, 6].includes(d.getUTCDay())) i--;
  }
  return d.toISOString().slice(0, 10);
}

export function dueIn(today, date) {
  if (!date || date < today) return null;
  const end = new Date(date + "T00:00:00Z");
  // Weekend receipts become usable at the next opening.
  while ([0, 6].includes(end.getUTCDay())) end.setUTCDate(end.getUTCDate() + 1);
  const diff = Math.floor((end - Date.parse(today)) / dayMs);
  let days = Math.floor(diff / 7) * 5;
  for (let i = 0; i < diff % 7; i++) {
    if (![0, 6].includes(end.getUTCDay())) days++;
    end.setUTCDate(end.getUTCDate() - 1);
  }
  return days;
}
function operations(item, quantity, priority, today, start) {
  let day = start;
  const steps = [];
  for (const op of item.operations || []) {
    if (op.stage === "completed") continue;
    const time = operationLeadTime(op, quantity, priority);
    if (op.hold) {
      time.days = null;
      time.reason = "Approve the operation instructions";
    } else if (op.purchase) {
      // The vendor's placed order fixes the return date. A what-if priority
      // change cannot silently shorten that commitment or add another fee.
      const expected = dueIn(today, op.expected);
      time.days =
        expected == null || day == null ? null : Math.max(0, expected - day);
      time.reason =
        expected == null
          ? "Confirm the vendor return date"
          : "Scheduled return " + op.expected;
      time.fee = 0;
    }
    if (time.days > 2000000) {
      time.days = null;
      time.reason = "Review the quantity and processing times";
    }
    const before = day;
    day = day == null || time.days == null ? null : day + time.days;
    steps.push({ ...op, ...time, start: before, finish: day });
  }
  return { day, steps };
}

function incoming(item, today) {
  return (item.receipts || [])
    .map((receipt) => {
      if (!receipt.id) {
        const day = dueIn(today, receipt.expected);
        return {
          ...receipt,
          day,
          reason: day === null ? "Confirm the purchase order date" : "",
        };
      }
      const result = operations(
        receipt,
        receipt.quantity,
        receipt.priority || "standard",
        today,
        0,
      );
      const reason = receipt.hold
        ? "Resolve the revision hold"
        : receipt.missing
          ? "Check the missing materials"
          : !receipt.operations.length
            ? "Check the work order"
            : result.steps.find((s) => s.days === null)?.reason;
      return { ...receipt, day: reason ? null : result.day, reason };
    })
    .sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity));
}

// First collect every parent of a shared part. Net that part once, then
// multiply its own inputs by the lot we really have to produce. Walking one
// branch to completion at a time could allocate the same seven screws twice.
function demand(root, quantity, today, balances) {
  const index = new Map(),
    list = [],
    visiting = new Set();
  function visit(item) {
    if (visiting.has(item.key))
      throw Error("Circular assembly. Review the component list.");
    if (index.has(item.key)) return index.get(item.key);
    visiting.add(item.key);
    const row = {
      // A multi-line estimate carries only remaining supply forward. Keep
      // each line's own revision, routing and BOM intact.
      item: balances?.has(item.key)
        ? { ...item, ...balances.get(item.key) }
        : item,
      need: 0,
      uses: [],
      inputs: [],
      arrivals: [],
      steps: [],
      problem: "",
    };
    if (item.available > row.item.available)
      row.otherLines = rounded(item.available - row.item.available);
    index.set(item.key, row);
    for (const { item: child, per } of item.children) {
      const target = visit(child);
      row.inputs.push({ row: target, per });
    }
    visiting.delete(item.key);
    list.push(row);
    return row;
  }
  const top = visit(root);
  top.need = quantity;
  for (const row of [...list].reverse()) {
    const { item, need } = row;
    if (!need) continue;
    const job = !!item.job;
    row.used = job ? 0 : Math.min(need, item.available || 0);
    let gap = rounded(need - row.used + (job ? 0 : item.backlog || 0));
    if (!job && gap > 0)
      row.scheduled = item.scheduled ?? incoming(item, today);
    for (const receipt of row.scheduled || []) {
      if (gap <= 0) break;
      const used = Math.min(gap, receipt.quantity);
      row.arrivals.push({ ...receipt, used });
      gap = rounded(gap - used);
    }
    row.short = gap;
    // A customer supplied entirely from stock need not wait for a restock.
    // Once a build is necessary, its inputs must cover the actual batch.
    row.lot = job
      ? quantity
      : gap > 0 && !item.purchase && item.reorderQty
        ? customerBuildQuantity(item, gap)
        : orderQuantity(item, gap);
    if (!row.lot || item.purchase) {
      row.inputs = [];
      continue;
    }
    for (const edge of row.inputs) {
      // A requirement smaller than one ledger unit still needs material.
      const scaled = row.lot * edge.per * scale;
      edge.need =
        Math.max(1, Math.ceil(scaled - Number.EPSILON * scaled * 2)) / scale;
      edge.row.need = rounded(edge.row.need + edge.need);
      edge.row.uses.push(edge);
    }
  }
  return { list: list.filter((row) => row.need > 0), top };
}

export function forecast(tree, quantity, priority, today, balances) {
  if (tree.job) quantity = tree.qty;
  if (!(quantity > 0 && quantity <= 1e9))
    throw Error("Enter a positive quantity up to one billion.");
  const { list, top } = demand(tree, quantity, today, balances);
  let fees = 0,
    unpriced = 0;
  // Move back up from the leaves. Independent inputs can arrive in parallel,
  // but all of them must be ready before the local route can start.
  for (const row of list) {
    const { item, lot } = row;
    let start = 0,
      driver;
    for (const edge of row.inputs) {
      if (start !== null && (edge.day === null || edge.day > start)) {
        start = edge.day;
        driver = edge;
      }
    }
    row.driver = driver;
    let finish = start;
    if (lot) {
      row.problem = item.problem || "";
      if (item.purchase) {
        finish = item.leadDays ?? null;
        if (finish === null) row.problem = "Enter the supplier lead time.";
      } else if (!item.operations?.length) {
        row.problem ||= item.assembly
          ? "Set the assembly time."
          : "Add manufacturing operations.";
      } else {
        const result = operations(item, lot, priority, today, start);
        row.steps = result.steps;
        finish = result.day;
        for (const step of row.steps) {
          if (step.fee === null) unpriced++;
          else fees += step.fee;
        }
      }
      if (finish > 2000000)
        row.problem = "Review the quantity and processing times.";
      if (row.problem) finish = null;
    }
    const sources = [
      { qty: row.used, day: 0 },
      ...row.arrivals.map((a) => ({ qty: a.used, day: a.day, receipt: a })),
      { qty: lot, day: finish },
    ];
    row.start = start;
    row.lotFinish = finish;
    row.finish = sources.reduce((day, s) => later(day, s.day), 0);
    // Attribute the stock and each receipt only once. A sibling supplied from
    // stock can start even when another use of that screw is waiting on a PO.
    let skip = item.job ? 0 : item.backlog || 0;
    for (const edge of row.uses) {
      let left = rounded(skip + edge.need);
      skip = 0;
      edge.day = 0;
      for (const source of sources) {
        if (left <= 0) break;
        const take = Math.min(left, source.qty);
        if (
          take > 0 &&
          edge.day !== null &&
          (source.day === null || source.day > edge.day)
        ) {
          edge.day = source.day;
          edge.receipt = source.receipt;
        }
        left = rounded(left - take);
        source.qty = rounded(source.qty - take);
      }
    }
  }
  const path = [];
  // A shared row can serve several dates. Follow only the receipt used
  // by this particular parent, then highlight the longest step on its path.
  let focus = top,
    limit,
    allocation,
    longest = -1;
  while (focus) {
    path.push(focus);
    const receipt = allocation
      ? allocation.receipt
      : focus.arrivals.find((a) => a.day === focus.finish);
    const step =
      receipt || focus.problem
        ? null
        : focus.steps.find((s) => s.days === null) ||
          [...focus.steps].sort((a, b) => b.days - a.days)[0];
    const duration = receipt
      ? receipt.day
      : focus.problem
        ? null
        : step
          ? step.days
          : (focus.item.leadDays ?? 0);
    if (duration === null || duration >= longest) {
      limit = { row: focus, step, receipt };
      longest = duration;
    }
    if (receipt || duration === null || !focus.driver) break;
    allocation = focus.driver;
    focus = allocation.row;
  }
  return {
    top,
    list,
    fees: Math.round(fees * 100) / 100,
    unpriced,
    days: top.finish,
    date: finishDate(today, top.finish),
    path,
    limit,
    priority,
  };
}
