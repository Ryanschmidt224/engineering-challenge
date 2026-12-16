import { node } from "./workshop-ui.js";

// The draft preview, purchase document and portal display the very same
// server-projected pairs. There are no editable fields in this snapshot.
export function appendSpecifications(container, line) {
  if (!line.specs?.length) return;
  const values = node("div", "", "po-specifications");
  for (const { label, value } of line.specs) {
    const row = node("div");
    row.append(node("span", label + " · "), node("span", value));
    values.append(row);
  }
  container.append(values);
}

export const verificationWarning =
  "Specifications have not been verified against the drawing. Check the print before placing this order.";

export const warnBeforePlacement = (order) =>
  order.lines.some(
    (line) => line.specState?.unverified ?? line.drawings?.length,
  );
