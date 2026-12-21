import { changeInventory } from "./inventory-client.js";
import { stockLocations } from "./stock-locations.js";

// Join by the original definition and ledger IDs, never by a label or by a
// placement's project. Keep all directory and order data out of local storage.
export function attachItemContext(items, state) {
  const people = new Map(state?.team?.people.map((p) => [p.id, p]));
  const assignments = new Map(
    state?.manufacturingOwners?.map((m) => [m.partId, m.personId]),
  );
  const balances = new Map(state?.items.map((i) => [i.id, i]));
  for (const item of items) {
    const owner = item.partOwner;
    const assignment = assignments.get(item.partId);
    item.owner = owner && (people.get(owner.id) || owner);
    item.mfg =
      assignment &&
      (people.get(assignment) || {
        id: assignment,
        name: "Unknown owner",
        archived: true,
      });
    const stock = (item.stockIds || [])
      .map((id) => balances.get(id))
      .filter((i) => i && !i.archived);
    item.bin = "";
    item.balances = state && item.stockIds ? [] : undefined;
    if (!stock.length) continue;
    const bins = new Set();
    item.balances = stock.map((i) => {
      for (const row of stockLocations(i))
        if (row.location) bins.add(row.location);
      return {
        quantity: i.onHand,
        unit: i.unit.normalize("NFKC").trim().toLowerCase(),
        available: i.available,
        committed: (i.committed || 0) + (i.customerDemand || 0),
        producing: i.inProduction || 0,
      };
    });
    item.bin = [...bins].join(", ");
  }
  return [...people.values()];
}

export function ownerControl(row, ctx) {
  const { item } = row;
  const select = document.createElement("select");
  select.className = "item-manufacturing-owner";
  select.setAttribute("aria-label", "Manufacturing owner for " + row.number);
  select.add(new Option("Unassigned", ""));
  for (const p of ctx.people) {
    if (!p.archived) select.add(new Option(p.name, p.id));
  }
  if (item.mfg?.archived) {
    const opt = new Option(item.mfg.name + " (archived)", item.mfg.id);
    opt.disabled = true;
    select.add(opt);
  }
  select.value = item.mfg?.id || "";
  select.dataset.part = item.partId;
  select.title = "New work is released to the manufacturing owner";
  select.onchange = () => ctx.assign(select, item);
  return select;
}

export async function saveManufacturingOwner(state, partId, personId) {
  return changeInventory(state, {
    action: "setManufacturingOwner",
    partId,
    personId,
  });
}
