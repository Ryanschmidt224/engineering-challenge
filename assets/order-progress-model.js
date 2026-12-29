import { carryForward } from "./sales-forecast.js";
import { forecast } from "./quote-model.js";

// Work backwards on the same weekday calendar used for the forward estimate.
// A Saturday promise means the part must be ready by Friday. Skip whole weeks
// together so an unusually long route cannot stall the order screen.
export function beforeWorkdays(deadline, days) {
  if (!deadline || days == null || days > 2000000) return "";
  const day = new Date(deadline + "T00:00:00Z");
  const back = (n) => day.setUTCDate(day.getUTCDate() - n);
  while ([0, 6].includes(day.getUTCDay())) back(1);
  back(7 * Math.floor(days / 5));
  for (let n = days % 5; n > 0; n--) back(day.getUTCDay() === 1 ? 3 : 1);
  return day.getUTCFullYear() >= 1000 ? day.toISOString().slice(0, 10) : "";
}

export function progressSchedule(tree, today) {
  // A spare can also be a component of another selection. Its open deficit
  // already appears as a direct branch. Keep that branch's net supply even
  // if the estimator sees the nested use first, or the same shortage would
  // enter twice through the nested stock record's customer backlog.
  const balances = new Map();
  for (const { item } of tree.children)
    if (item.uncovered)
      balances.set(item.key, {
        available: 0,
        backlog: 0,
        receipts: item.receipts,
        uncovered: true,
      });
  // Before release there is no reservation to protect earlier customers'
  // inputs. Simulate those builds against the same bins and receipts, then
  // show only this customer's share. Never write these estimates to stock.
  for (const { item } of tree.children) {
    if (!item.priorBuild) continue;
    const earlier = forecast(
      item,
      item.priorBuild,
      tree.priority,
      today,
      balances,
    );
    for (const row of earlier.list) carryForward(balances, row);
  }
  const result = forecast(tree, 1, tree.priority, today, balances);
  result.top.needBy = tree.dueDate;
  // Reverse topological order visits every parent before a shared component.
  // If several branches need a common lot, plan it against the earliest use.
  for (const row of [...result.list].reverse()) {
    let by = row.needBy;
    for (const step of [...row.steps].reverse()) {
      step.needBy = by;
      by = beforeWorkdays(by, step.days);
    }
    if (row.problem) by = "";
    row.startBy = row.item.purchase
      ? beforeWorkdays(by, row.item.leadDays)
      : by;
    for (const input of row.inputs) {
      input.needBy = by;
      if (by && (!input.row.needBy || by < input.row.needBy))
        input.row.needBy = by;
    }
  }
  return result;
}
