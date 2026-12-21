// Existing stock keeps its original location, including an unnamed bin.
// Only secondary quantities are stored. Use the ledger's four decimal places
// when calculating the default balance, even for fractional units.
const units = (quantity) => Math.round(quantity * 10000);

export function locationKey(location) {
  return (location ?? "").normalize("NFKC").trim().toLowerCase();
}

export function stockLocations(item) {
  let remaining = units(item.onHand);
  const others = (item.locations || []).map(({ location, quantity }) => {
    remaining -= units(quantity);
    return { location, quantity };
  });
  return [
    { location: item.location || "", quantity: remaining / 10000 },
    ...others,
  ];
}

export function locationQuantity(item, location = item.location) {
  const key = locationKey(location);
  return (
    stockLocations(item).find((row) => locationKey(row.location) === key)
      ?.quantity ?? 0
  );
}
