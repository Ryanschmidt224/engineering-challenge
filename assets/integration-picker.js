import { passedTests } from "./integration-trace.js";
import { node } from "./workshop-ui.js";

// Present the tested sets as indivisible choices. Independent checkboxes
// for their components could silently pair two untested halves.
export function integrationPicker(host, order, quantity, items) {
  const tests = passedTests(order),
    controls = [];
  host.append(
    node(
      "strong",
      "Select " +
        quantity +
        " tested " +
        (quantity === 1 ? "assembly" : "assemblies"),
    ),
  );
  for (const event of tests) {
    const summary = event.testedPicks.map((row) => {
      const part = items.get(row.stockId);
      const label = row.serials.length
        ? "S/N " + row.serials.join(", ")
        : row.lot
          ? "Lot " + row.lot
          : "Opening or outside stock";
      return [part?.sku, label].filter(Boolean).join(" · ");
    });
    const label = node("label", summary.join(" · "), "customer-rules");
    const input = node("input");
    input.type = "checkbox";
    input.checked = quantity === tests.length;
    label.prepend(input);
    host.append(label);
    controls.push([input, event.testId]);
  }
  return () => ({
    integrationIds: controls
      .filter(([control]) => control.checked)
      .map(([, id]) => id),
  });
}
