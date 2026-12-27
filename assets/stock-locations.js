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

// Show the same pick path that the ledger will post. A system may need
// more of one component than fits in a single bin. Use its default bin
// first, then the remaining stored locations in their displayed order.
export function configurationPicks(configuration, items, quantity) {
  const picks = [];
  for (const part of configuration.parts) {
    const item = items.get(part.stockId);
    if (!item || item.archived || item.unit !== part.unit)
      throw Object.assign(
        Error("Check the stock record and unit for " + part.name + "."),
        { status: 409 },
      );
    let remaining = units(part.quantity) * quantity;
    for (const bin of stockLocations(item)) {
      if (!remaining) break;
      const taken = Math.min(remaining, units(bin.quantity));
      if (taken <= 0) continue;
      picks.push({ part, location: bin.location, quantity: taken / 10000 });
      remaining -= taken;
    }
    if (remaining)
      throw Object.assign(
        Error("Insufficient stock for " + part.name + ". Refresh the order."),
        { status: 409 },
      );
  }
  return picks;
}
