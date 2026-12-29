import { inspectDelivery } from "./purchase-inspection.js";
import { node } from "./workshop-ui.js";
import {
  field,
  lineTitle,
  purchaseForm,
  qtyField,
  remaining,
} from "./purchase-dialog.js";

// Members receive a projection limited to their own order. The same controls
// work on both pages and need no pricing, directory or inventory records.
export function receiveOrder(order, save) {
  if (
    order.lines.some((l) => l.pendingInspection && !l.reviewHold && !l.batchId)
  )
    return inspectDelivery(order, save);
  const body = node("div", "", "purchase-receipt");
  const required =
    !!order.rfqId || order.lines.some((line) => line.inspectionRequired);
  const hold = node("input");
  hold.type = "checkbox";
  hold.checked = hold.disabled = required;
  const label = node("label", "", "purchase-hold");
  label.append(hold, "Inspect before accepting");
  const purpose = node("p", "", "muted");
  function describe() {
    purpose.textContent = hold.checked
      ? "This delivery waits for inspection. Stock and work progress stay unchanged."
      : "Record only accepted items. Stock and linked orders update immediately.";
  }
  hold.onchange = describe;
  describe();
  const header = node("div", "", "purchase-receipt-head");
  const entries = [];
  const fill = window.BSUI.button("Fill remaining", () => {
    for (const { input } of entries) input.value = input.max;
    entries[0]?.input.focus();
  });
  header.append(
    node("strong", [order.number, order.vendor].filter(Boolean).join(" · ")),
    fill,
  );
  body.append(
    header,
    node("p", "Enter only what arrived. Leave other quantities blank."),
  );
  for (const [index, line] of order.lines.entries()) {
    if (line.batchId || line.reviewHold || remaining(line) <= 0) continue;
    const row = node("div", "", "purchase-receipt-row");
    const duplicate = order.lines.some(
      (other) => other.id !== line.id && lineTitle(other) === lineTitle(line),
    );
    const name =
      (duplicate ? "Line " + (index + 1) + " · " : "") + lineTitle(line);
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", name);
    const description = node("div");
    description.append(
      node("strong", name),
      node("div", remaining(line) + " " + line.unit + " remaining", "muted"),
    );
    row.append(description);
    const input = qtyField(row, "Receive now", "", remaining(line), line.unit);
    input.placeholder = "0";
    entries.push({ lineId: line.id, input });
    body.append(row);
  }
  body.append(label, purpose);
  const note = field(body, "Receipt note", node("textarea"));
  note.maxLength = 2000;
  note.rows = 2;
  return purchaseForm({
    title: "Receive items",
    submitLabel: "Record receipt",
    content: body,
    collect() {
      const lines = entries
        .map(({ lineId, input }) => ({ lineId, quantity: input.valueAsNumber }))
        .filter((line) => line.quantity > 0);
      if (!lines.length) {
        entries[0]?.input.focus();
        throw Error("Enter a positive quantity for at least one line.");
      }
      return {
        lines: hold.checked
          ? lines.map(({ lineId, quantity }) => ({
              lineId,
              delivered: quantity,
            }))
          : lines,
        note: note.value.trim(),
      };
    },
    save,
  });
}
