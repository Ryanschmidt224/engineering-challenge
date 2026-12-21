// Older Workshop-linked items predate the explicit source choice. Treat their
// existing selection as purchased unless the owner explicitly chose otherwise.
export const itemSupply = (item, selection = null) =>
  item.fields?.supply || (selection ? "purchased" : "made");

export const vendorPurchaseTypes = Object.freeze({
  made_to_order: "Made to order by vendor",
  off_the_shelf: "Purchased off the shelf",
});
const sourceLabels = {
  made: "Made in house",
  ...vendorPurchaseTypes,
  purchased: "Purchased from outside vendor",
};

export function partSourceChoice(fields, supply = fields.supply) {
  return supply === "purchased" ? fields.purchase_type || supply : supply;
}

export function partSourceLabel(fields, purchasing = true) {
  return sourceDisplayLabel(sourceLabels[partSourceChoice(fields)], purchasing);
}

// The design keeps its original sourcing type even with purchasing paused.
export function sourceDisplayLabel(label, purchasing) {
  if (!purchasing && label === sourceLabels.made_to_order)
    return "Made to order";
  if (!purchasing && label === sourceLabels.purchased) return "Purchased";
  return label;
}

export function partSourceChoices(current, purchasing = true) {
  return Object.keys(sourceLabels)
    .filter((value) => value !== "purchased" || current === "purchased")
    .map((value) => ({
      value,
      label: sourceDisplayLabel(sourceLabels[value], purchasing),
    }));
}

export const hasManufacturerFields = (item, selection = null) =>
  item.kind === "part" &&
  !item.is_assembly &&
  itemSupply(item, selection) === "purchased";
