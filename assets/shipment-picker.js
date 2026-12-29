import { shipmentChoices } from "./shipment-trace.js";
import { node } from "./workshop-ui.js";

// Bind selections to immutable work order IDs. The ledger rechecks them on
// submit in case another operator shipped or issued a piece in the meantime.
export function shipmentPicker(host, state, order, quantity, mode = "ship") {
  const choices = [];
  for (const { stockId, sku, required, sources } of shipmentChoices(
    state,
    order,
    quantity,
    mode,
  )) {
    host.append(
      node(
        "strong",
        sku +
          " · Select " +
          required +
          (mode === "adjust"
            ? " to remove"
            : mode === "test"
              ? " to test"
              : " to pick"),
      ),
    );
    if (!sources.length)
      host.append(
        node(
          "p",
          "No eligible labels. Check stock, revision, test status and other orders.",
          "shop-warning",
        ),
      );
    for (const {
      sourceWorkOrderId,
      number,
      lot,
      serials,
      max,
      initial,
    } of sources) {
      const row = node("div", "", "customer-rules");
      const caption =
        [number, lot && "Lot " + lot].filter(Boolean).join(" · ") ||
        "Opening or outside stock";
      if (serials.length) {
        row.append(node("span", caption));
        const controls = serials.map((serial) => {
          const label = node(
            "label",
            (mode === "test" ? "Test " : "") + "S/N " + serial,
          );
          const input = node("input");
          input.type = "checkbox";
          input.checked = !!initial;
          label.append(input);
          row.append(label);
          return input;
        });
        choices.push(() => {
          const selected = serials.filter((_, i) => controls[i].checked);
          return {
            stockId,
            sourceWorkOrderId,
            serials: selected,
            quantity: selected.length,
          };
        });
      } else {
        const label = node("label", caption + " · " + max + " available");
        const input = node("input", "", "ui-control");
        input.type = "number";
        input.step = "0.0001";
        input.min = "0";
        input.max = String(Math.min(required, max));
        input.value = String(initial);
        label.append(input);
        row.append(label);
        choices.push(() => ({
          stockId,
          sourceWorkOrderId,
          quantity: input.valueAsNumber,
        }));
      }
      host.append(row);
    }
  }
  return () =>
    choices.length
      ? {
          tracePicks: choices.map((get) => get()).filter((row) => row.quantity),
        }
      : {};
}
