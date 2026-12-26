// Route setup is charged once per lot. Machine and labor may overlap, so
// use the longer cycle as the default for a single blended shop rate.
// A finished assembly's stock value may already include all of its labor.
// Only use the stock price as a default when no process is being priced.
export function salesDefaults(plan, stock) {
  const steps = (plan?.operations || []).filter((op) => op.title);
  const values = {
    material:
      !steps.length && stock?.unitCents != null ? stock.unitCents / 100 : 0,
    setup: 0,
    cycle: 0,
    rate: plan?.rate || 0,
    service: 0,
    extra: 0,
  };
  for (const op of steps) {
    if (op.source === "outside") {
      values.service += op.partCost || 0;
      values.extra += op.batchCost || 0;
    } else {
      values.setup += op.setup || 0;
      values.cycle += Math.max(op.labor || 0, op.machine || 0);
    }
  }
  for (const k of Object.keys(values))
    values[k] = Math.round(values[k] * 100) / 100;
  return values;
}
