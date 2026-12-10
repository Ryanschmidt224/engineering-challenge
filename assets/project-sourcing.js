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

export const partSourceLabel = (fields) =>
  sourceLabels[partSourceChoice(fields)];

export function partSourceChoices(current) {
  return Object.entries(sourceLabels)
    .filter(([value]) => value !== "purchased" || current === "purchased")
    .map(([value, label]) => ({ value, label }));
}

export const hasManufacturerFields = (item, selection = null) =>
  item.kind === "part" &&
  !item.is_assembly &&
  itemSupply(item, selection) === "purchased";
