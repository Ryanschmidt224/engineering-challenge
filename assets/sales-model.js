// The shop and the customer must see the same extended amount. Price the
// replacement cost of every unit, including any we can ship from stock.
// Setup is a lot cost. Pass rush fees through after applying the target margin.
export function priceQuote(q, fees = q.fees || 0) {
  const cents = (value) => Math.round((value + Number.EPSILON) * 100);
  const rows = [
    ["Material and parts", cents(q.material * q.quantity)],
    ["Setup", cents((q.setup * q.rate) / 60)],
    ["Shop time", cents((q.cycle * q.quantity * q.rate) / 60)],
    ["Outside processing", cents(q.service * q.quantity)],
    ["Other batch costs", cents(q.extra)],
    ["Expedite fees", cents(fees)],
  ];
  const base = rows.slice(0, -1).reduce((sum, row) => sum + row[1], 0);
  const rush = rows.at(-1)[1],
    costCents = base + rush;
  const price = (base / (1 - q.margin / 100) + rush) / q.quantity;
  // Correct floating point noise on exact-cent quotes before rounding up.
  const unitCents = Math.ceil(price - Number.EPSILON * Math.abs(price) * 2);
  const totalCents = Math.round(unitCents * q.quantity);
  const profitCents = totalCents - costCents;
  if (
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
