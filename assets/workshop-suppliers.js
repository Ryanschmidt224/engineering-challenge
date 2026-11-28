import { costEditor } from "./cost-editor.js?v=standard-cost-20261128";
import {
  workshopCost,
  unitCost,
} from "./cost-model.js?v=standard-cost-20261128";
import {
  panel,
  field,
  node,
  button,
} from "./workshop-ui.js?v=workshop-values-20261128";
export function supplierLinksEditor(record, mark, repaint) {
  const ordering = panel("Supplier links");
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
