import { node } from "./workshop-ui.js";
import { field, lineTitle, purchaseForm, qtyField } from "./purchase-dialog.js";

// Inspection uses the same order revision and duplicate-submission protection
// as a receipt. Leaving part of a delivery undecided keeps it in inspection.
export function inspectDelivery(order, save) {
  const body = node("div", "", "purchase-receipt"),
    entries = [];
  body.append(
    node("strong", order.number + " · " + order.vendor),
    node(
      "p",
      "Enter what passed and what needs replacement. Leave undecided quantities here for later inspection.",
    ),
  );
  for (const line of order.lines) {
    const held = line.pendingInspection;
    if (!held || line.reviewHold || line.batchId) continue;
    const row = node("div", "", "inspection-row");
    const label = lineTitle(line);
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", label);
    row.append(
      node(
        "strong",
        label + " · " + held + " " + line.unit + " awaiting inspection",
      ),
    );
    const pass = qtyField(row, "Accept", held, held, line.unit),
      fail = qtyField(row, "Reject", 0, held, line.unit);
    entries.push({ pass, fail, line });
    row.append(
      node(
        "div",
        line.stockId
          ? "Accepted quantity goes to stock."
          : line.opId
            ? "Accepted work goes back to manufacturing."
            : "Accepted quantity counts against the PO.",
        "muted",
      ),
    );
    body.append(row);
  }
  const note = field(body, "Inspection notes", node("textarea"));
  note.maxLength = 2000;
  note.placeholder = "A reason is required for rejected pieces.";
  return purchaseForm({
    title: "Inspect delivery",
    submitLabel: "Record inspection",
    content: body,
    save,
    collect() {
      const lines = [];
      for (const { pass, fail, line } of entries) {
        const quantity = Number(pass.value),
          rejected = Number(fail.value);
        if (!quantity && !rejected) continue;
        if (
          Math.round((quantity + rejected) * 10000) >
          Math.round(line.pendingInspection * 10000)
        )
          throw Error("Accepted and rejected quantities exceed the delivery.");
        if (rejected && !note.value.trim())
          throw Error("Enter a reason for the rejected pieces.");
        lines.push({ lineId: line.id, quantity, rejected });
      }
      if (!lines.length) throw Error("Accept or reject at least one quantity.");
      return { lines, note: note.value.trim() };
    },
  });
}
