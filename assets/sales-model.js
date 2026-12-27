import { lineAmount } from "./purchase-cost.js";

// The shop and the customer must see the same extended amount. Price the
// replacement cost of every unit, including any we can ship from stock.
// Setup is a lot cost. Pass rush fees through after applying the target margin.
export function priceQuote(q, fees = q.fees || 0) {
  const fixed =
    q.kind === "configured" || q.kind === "stock" || q.kind === "service";
  const {
    material = 0,
    setup = 0,
    rate = 0,
    cycle = 0,
    service = 0,
    extra = 0,
    quantity,
  } = q;
  const cents = (value) => Math.round((value + Number.EPSILON) * 100);
  const rows = [
    ["Material and parts", cents(material * quantity)],
    ["Setup", cents((setup * rate) / 60)],
    ["Shop time", cents((cycle * quantity * rate) / 60)],
    ["Outside processing", cents(service * quantity)],
    ["Other batch costs", cents(extra)],
    ["Expedite fees", cents(fees)],
  ];
  const base = rows.slice(0, -1).reduce((sum, row) => sum + row[1], 0);
  const rush = rows.at(-1)[1],
    costCents = base + rush;
  // A fixed selling price is a promise. Rush costs affect profit, but
  // only a custom line passes those costs through to the customer.
  const price = (base / (1 - (q.margin ?? 0) / 100) + rush) / quantity;
  const unitCents = fixed
    ? q.fixedCents
    : Math.ceil(price - Number.EPSILON * Math.abs(price) * 2);
  // Keep the original rounding for already-issued cost-plus offers.
  const totalCents = fixed
    ? lineAmount({ quantity, unitCents })
    : Math.round(unitCents * quantity);
  const profitCents = totalCents - costCents;
  if (
    unitCents < 0 ||
    ![costCents, unitCents, totalCents, profitCents].every(Number.isSafeInteger)
  )
    throw Object.assign(Error("Use smaller costs or a smaller quantity."), {
      status: 400,
    });
  return {
    rows,
    costCents,
    unitCents,
    totalCents,
    profitCents,
    actual: totalCents ? (100 * profitCents) / totalCents : 0,
  };
}
