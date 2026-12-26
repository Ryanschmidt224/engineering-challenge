import { requestResult } from "./request-result.js";
import { changeInventory } from "./inventory-client.js";
import { stockLocations } from "./stock-locations.js";
import { openOrderCounts } from "./work-order-stock.js";
import { catalogOnly } from "./item-directory.js";
import { featureVisibility } from "./feature-visibility.js";

// Join by the original definition and ledger IDs, never by a label or by a
// placement's project. Keep all directory and order data out of local storage.
export function attachItemContext(items, state, showTeam = true) {
  const people = new Map(
    showTeam ? state?.team?.people.map((p) => [p.id, p]) : [],
  );
  const assignments = new Map(),
    productAssignments = new Map();
  for (const { partId, productId, personId } of state?.manufacturingOwners ||
    []) {
    if (partId) assignments.set(partId, personId);
    else if (productId) productAssignments.set(productId, personId);
  }
  const balances = new Map(state?.items.map((i) => [i.id, i]));
  // Owner edits return the full ledger, including any jobs just released.
  const counts =
    state?.openOrderCounts ??
    (state?.workOrders && openOrderCounts(state.workOrders));
  for (const item of items) {
    const owner = showTeam && item.partOwner;
    item.openOrders =
      counts && item.partId && item.kind === "part"
        ? (counts[item.partId] ?? 0)
        : null;
    // Inventory resolves a unique first placement to its numbered part.
    // Never copy an assignment across parts that share a Workshop listing.
    const assignment = !showTeam
      ? null
      : item.partId
        ? assignments.get(item.partId)
        : productAssignments.get(item.productId);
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

export const ownerLabel = (key) =>
  key === "owner" ? "Engineering owner" : "Manufacturing owner";

export const ownerPart = (item) =>
  item.part_number && item.part_number !== "—" ? item.part_number : item.name;

export const canAssignOwner = (item) =>
  !item.archived &&
  (item.partId || (catalogOnly(item) && item.membershipRevision));

export function ownerControl(item, ctx, key) {
  const current = item[key];
  const select = document.createElement("select");
  select.className = "item-owner";
  select.setAttribute(
    "aria-label",
    ownerLabel(key) + " for " + ownerPart(item),
  );
  if (!current) {
    const placeholder = new Option("Unassigned", "");
    placeholder.disabled = true;
    select.add(placeholder);
  }
  for (const p of ctx.people) {
    if (!p.archived) select.add(new Option(p.name, p.id));
  }
  select.value = current?.id || "";
  if (current && select.selectedIndex < 0) {
    const opt = new Option(
      current.name + (current.archived ? " (archived)" : " (unavailable)"),
      current.id,
    );
    opt.disabled = true;
    select.add(opt);
    select.value = current.id;
  }
  select.dataset.part = item.partId || item.itemId;
  if (ctx.bulk.active) {
    ctx.bulk.bindOwner(select, item, key);
    return select;
  }
  select.title =
    key === "owner"
      ? "Engineering responsibility for this part"
      : featureVisibility().production
        ? "New work is released to the manufacturing owner"
        : "Manufacturing responsibility for this part";
  select.onchange = () => ctx.assign(select, item, key);
  return select;
}

// Resolve the stable company record only when editing. The operator's
// original selection must still be current, even if a different tab has
// already moved this responsibility.
export async function saveEngineeringOwner(item, ownerId) {
  const params = new URLSearchParams({
    view: "part-owners",
    project: item.projectId || "",
    item: item.itemId,
    ...(item.partId && { partId: item.partId }),
  });
  const endpoint = "/api/project-engine/responsibilities?" + params;
  const current = await requestResult(endpoint, { cache: "no-store" });
  const { record, revision } = current;
  if (!record || record.ownerId !== (item.owner?.id ?? null))
    throw Error(
      "Engineering ownership changed. Refresh Parts before transferring this responsibility.",
    );
  const saved = await requestResult(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      revision,
      operationId: crypto.randomUUID(),
      action: "transfer",
      ids: [record.id],
      ownerId,
    }),
  });
  if (saved.record?.id !== record.id || saved.record?.ownerId !== ownerId)
    throw Error("Refresh Parts to check the current engineering owner.");
  return { id: ownerId, name: saved.record.ownerName };
}

export async function saveManufacturingOwner(state, item, personId) {
  return changeInventory(state, {
    action: "setManufacturingOwner",
    ...(item.partId
      ? { partId: item.partId }
      : {
          productId: item.productId,
          expectedProductRevision: item.expectedProductRevision,
        }),
    personId,
  });
}
