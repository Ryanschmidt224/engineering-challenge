// Preserve a pre-migration balance. The live API rejects a second stock
// record for the same company part and unit, even through a different pin.
export function legacyStock(f, ref, onHand) {
  const id = crypto.randomUUID();
  const item = {
    id,
    name: "Gauge",
    sku: "",
    productId: "",
    unit: "pcs",
    archived: false,
    onHand,
    ...ref,
  };
  f.db.sqlite
    .prepare(
      "INSERT INTO inventory_records(owner_id,kind,id,payload) VALUES(?,'items',?,?)",
    )
    .run(f.owner.id, id, JSON.stringify(item));
  return id;
}
