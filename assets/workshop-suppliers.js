import {
  panel,
  field,
  node,
  button,
} from "./workshop-ui.js?v=workshop-values-20261128";
export function supplierLinksEditor(record, mark, repaint) {
  const ordering = panel("Supplier links");
  const price = field(
    "Unit price (USD)",
    record.unit_price,
    (value) => {
      record.unit_price = value;
      mark();
    },
    { type: "number" },
  );
  price.querySelector("input").min = "0";
  price.querySelector("input").title =
    "Price for one part, in USD. Leave blank when unknown; zero is allowed. Copies into project cost estimates when this product is selected. Existing project copies keep their recorded prices.";
  ordering.append(price);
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
