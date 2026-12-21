import { costEditor } from "./cost-editor.js";
import { workshopCost, unitCost } from "./cost-model.js";
import { panel, field, node, button } from "./workshop-ui.js";
export function supplierLinksEditor(record, mark, repaint, purchasing = true) {
  const ordering = panel(purchasing ? "Supplier links" : "Part cost");
  ordering.append(
    costEditor(workshopCost(record), (cost) => {
      Object.assign(record, {
        cost_basis: cost.basis,
        unit_price: unitCost(cost),
        bulk_cost: cost.basis === "per_package" ? cost.price : null,
        package_quantity: cost.packageQuantity,
      });
      mark();
    }),
  );
  if (!purchasing) return ordering;
  record.supplier_links.forEach((supplier, index) => {
    const row = node("fieldset", "", "supplier-reference");
    row.append(node("legend", "Supplier " + (index + 1)));
    for (const [key, label] of [
      ["supplier", "Supplier"],
      ["part_number", "Supplier part number"],
      ["url", "Order URL"],
    ])
      row.append(
        field(
          label,
          supplier[key] || "",
          (value) => {
            supplier[key] = value;
            mark();
          },
          { type: key === "url" ? "url" : "text" },
        ),
      );
    row.append(
      button(
        "Remove supplier link",
        () => {
          record.supplier_links.splice(index, 1);
          mark();
          repaint();
        },
        "button--quiet",
      ),
    );
    ordering.append(row);
  });
  ordering.append(
    button("Add supplier link", () => {
      record.supplier_links.push({ supplier: "", part_number: "", url: "" });
      mark();
      repaint();
    }),
  );
  return ordering;
}
