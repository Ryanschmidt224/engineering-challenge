import { costEditor } from "./cost-editor.js";
import { costRows, workshopCost, unitCost } from "./cost-model.js";
import { panel, field, node, button, readValue } from "./workshop-ui.js";

const supplierFields = [
  ["supplier", "Supplier"],
  ["part_number", "Supplier part number"],
  ["url", "Order URL"],
];

export function supplierLinksTemplate() {
  const section = panel("Supplier links");
  section.append(
    node(
      "p",
      "Every product includes Cost, Purchased, Parts per package, Supplier, Supplier part number, and Order URL.",
    ),
  );
  return section;
}

export function supplierLinksRead(record) {
  const section = panel("Supplier links");
  for (const [label, value] of costRows(workshopCost(record)))
    section.append(readValue(label, value));
  const suppliers = record.supplier_links.length ? record.supplier_links : [{}];
  for (const supplier of suppliers)
    for (const [key, label] of supplierFields)
      section.append(
        readValue(label, supplier[key] || "—", { url: key === "url" }),
      );
  return section;
}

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
  const suppliers = record.supplier_links;
  const starter = {};
  (suppliers.length ? suppliers : [starter]).forEach((supplier, index) => {
    const row = node("fieldset", "", "supplier-reference");
    row.append(node("legend", "Supplier " + (index + 1)));
    const remove = button(
      "Remove supplier link",
      () => {
        suppliers.splice(index, 1);
        mark();
        repaint();
      },
      "button--quiet",
    );
    remove.hidden = supplier === starter;
    for (const [key, label] of supplierFields)
      row.append(
        field(
          label,
          supplier[key] || "",
          (value) => {
            if (!suppliers.length) suppliers.push(supplier);
            supplier[key] = value;
            remove.hidden = false;
            mark();
          },
          { type: key === "url" ? "url" : "text" },
        ),
      );
    row.append(remove);
    ordering.append(row);
  });
  ordering.append(
    button("Add supplier link", () => {
      if (!suppliers.length) suppliers.push(starter);
      suppliers.push({});
      mark();
      repaint();
    }),
  );
  return ordering;
}
