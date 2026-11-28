// Shared USD cost contract. A blank price is unknown, never a free part.
export function normalizeCost(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !["per_part", "per_package"].includes(value.basis) ||
    value.currency !== "USD" ||
    (value.price !== null &&
      (typeof value.price !== "number" ||
        !Number.isFinite(value.price) ||
        value.price < 0 ||
        value.price > 1e9)) ||
    !Number.isInteger(value.packageQuantity) ||
    value.packageQuantity < 1 ||
    value.packageQuantity > 1e9
  )
    throw Error(
      "Enter a nonnegative USD cost and a whole number of parts per package.",
    );
  return {
    price: value.price,
    basis: value.basis,
    packageQuantity: value.basis === "per_package" ? value.packageQuantity : 1,
    currency: "USD",
  };
}
export const emptyCost = () => ({
  price: null,
  basis: "per_part",
  packageQuantity: 1,
  currency: "USD",
});
export const unitCost = (cost) =>
  cost?.price == null
    ? null
    : cost.price / (cost.basis === "per_package" ? cost.packageQuantity : 1);
export const money = (value) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
  }).format(value);
export function workshopCost(record = {}) {
  record ||= {};
  const basis =
    record.cost_basis ??
    (record.bulk_cost != null ? "per_package" : "per_part");
  return normalizeCost({
    price:
      basis === "per_package"
        ? (record.bulk_cost ?? null)
        : (record.unit_price ?? null),
    basis,
    packageQuantity:
      record.package_quantity === undefined ? 1 : record.package_quantity,
    currency: "USD",
  });
}
export function workshopCostFields(cost) {
  const p = normalizeCost(cost);
  return {
    cost_basis: p.basis,
    unit_price: unitCost(p),
    bulk_cost: p.basis === "per_package" ? p.price : null,
    package_quantity: p.packageQuantity,
  };
}
export function costRows(cost) {
  if (!cost) return [];
  return [
    ["Cost", cost.price === null ? "Not recorded" : money(cost.price)],
    ["Purchased", cost.basis === "per_package" ? "Per package" : "Per part"],
    ...(cost.basis === "per_package"
      ? [
          [
            "Parts per package",
            String(cost.packageQuantity) +
              (cost.price === null
                ? ""
                : " · " + money(unitCost(cost)) + " per part"),
          ],
        ]
      : []),
  ];
}

export function recordedPrice(item) {
  const f = item.fields || {};
  if (f.cost) return f.cost.price === null ? null : f.cost;
  if (f.supply === "purchased") {
    const quantity = f.package_quantity || 1;
    if (typeof f.bulk_cost === "number")
      return {
        price: f.bulk_cost,
        packageQuantity: quantity,
        basis: "per_package",
        currency: "USD",
      };
    if (typeof f.individual_cost === "number")
      return {
        price: f.individual_cost,
        packageQuantity: quantity,
        basis: "per_part",
        currency: "USD",
      };
  }
  if (typeof f.workshop_unit_price === "number")
    return {
      price: f.workshop_unit_price,
      packageQuantity: 1,
      basis: "per_part",
      currency: "USD",
    };
  const specs = item.fields?.specs || [],
    find = (labels) => {
      const rows = specs.filter(
        (s) =>
          labels.includes(s.label) &&
          typeof s.value === "number" &&
          Number.isFinite(s.value) &&
          s.value >= 0,
      );
      return rows.length === 1 ? rows[0] : null;
    },
    unit = find([
      "Historical individual price",
      "Historical part price",
      "Unit price",
    ]),
    pack = find(["Historical package price", "Package price"]),
    quantity = find(["Historical package quantity", "Package quantity"]);
  if (pack?.unit === "USD" && quantity?.value > 0)
    return {
      price: pack.value,
      packageQuantity: quantity.value,
      basis: "per_package",
      currency: "USD",
    };
  if (unit?.unit === "USD")
    return {
      price: unit.value,
      packageQuantity: quantity?.value > 0 ? quantity.value : 1,
      basis: "per_part",
      currency: "USD",
    };
  return null;
}
