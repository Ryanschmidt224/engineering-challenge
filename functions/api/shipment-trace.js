import { shipmentChoices } from "../../assets/shipment-trace.js";
import { units, scale } from "../../assets/work-order-stock.js";

function conflict() {
  throw Object.assign(
    Error(
      "Choose the exact available serial numbers or lot quantities for this shipment.",
    ),
    { status: 409 },
  );
}

// Never store client-supplied work order labels or counts as evidence.
// Resolve each selection against the same stock snapshot as the deduction.
export function shipmentTrace(state, order, quantity, command, mode = "ship") {
  const input = command.tracePicks;
  if (input !== undefined && !Array.isArray(input)) conflict();
  const pending = new Set(input);
  const tracePicks = [];
  for (const { stockId, required, sources } of shipmentChoices(
    state,
    order,
    quantity,
    mode,
  )) {
    let remaining = units(required);
    for (const source of sources) {
      const { sourceWorkOrderId, number, lot, max, initial } = source;
      const pick =
        input === undefined
          ? initial && { quantity: initial, serials: source.serials }
          : input.find(
              (row) =>
                row?.stockId === stockId &&
                row.sourceWorkOrderId === sourceWorkOrderId,
            );
      if (!pick) continue;
      pending.delete(pick);
      const { quantity: count, serials = [] } = pick;
      if (
        !Number.isFinite(count) ||
        count <= 0 ||
        count > max ||
        units(count) / scale !== count ||
        !Array.isArray(serials)
      )
        conflict();
      const selected = new Set(serials);
      const actual = source.serials.filter((serial) => selected.has(serial));
      if (
        actual.length !== serials.length ||
        (source.serials.length && count !== actual.length)
      )
        conflict();
      remaining -= units(count);
      tracePicks.push({
        stockId,
        sourceWorkOrderId,
        number,
        lot,
        quantity: count,
        serials: actual,
      });
    }
    if (remaining) conflict();
  }
  if (pending.size) conflict();
  return tracePicks.length ? { tracePicks } : {};
}
