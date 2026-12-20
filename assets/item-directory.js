import { itemNameKey } from "./project-identity.js";
import { itemTypeLabel } from "./system-labels.js";

export const itemColumns = [
  ["number", "Item number"],
  ["name", "Name"],
  ["type", "Type"],
  ["revision", "Latest rev"],
  ["qty", "Qty"],
  ["where", "Where used"],
];

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const compare = names.compare;
const format = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 });

// One inventory balance per unit, independent of where an item is placed.
// A missing balance means untracked. Zero means an empty, tracked bin.
function onHand(item) {
  const empty = { qty: null, quantity: "—" };
  if (item.kind === "code" || item.kind === "document" || !item.stock?.length)
    return empty;
  const totals = new Map();
  for (const { quantity, unit = "pcs" } of item.stock) {
    if (!Number.isFinite(quantity)) return empty;
    totals.set(unit, (totals.get(unit) || 0) + quantity);
  }
  const groups = [...totals].sort(([left], [right]) => compare(left, right));
  return {
    qty: groups.length === 1 ? groups[0][1] : null,
    quantity: groups
      .map(
        ([unit, value]) =>
          format.format(value) +
          (unit === "pcs" && groups.length === 1 ? "" : " " + unit),
      )
      .join(" · "),
  };
}

// A standalone numbered item still has an owning library workspace. Only a
// Workshop product awaiting its first placement has no workspace at all.
export const catalogOnly = (item) =>
  item.projectId === null && !!item.productId;

export const workshopListed = (item) =>
  !!item.productId && item.workshopListed !== false;

export function membershipTarget(items, id, projectId) {
  if (!projectId)
    return items.find(
      (item) => item.productId === id && item.membershipRevision,
    );
  const matches = (row) => row.itemId === id && row.projectId === projectId;
  return items.find((item) => matches(item) || item.uses.some(matches));
}

export function directoryRows(
  items,
  {
    projectId = "",
    filter = "",
    type = "",
    search = "",
    selected = null,
    projectName = (use) => use.projectName,
  } = {},
) {
  const repeated = new Set(),
    seen = new Set();
  if (filter === "repeated") {
    for (const item of items) {
      const name = itemNameKey(item.name);
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
    }
  }
  const match = (row) =>
    selected.partId !== undefined
      ? row.partId === selected.partId
      : row.itemId === selected.itemId && row.projectId === selected.projectId;
  const terms = itemNameKey(search).split(" ").filter(Boolean);
  const rows = [];
  for (const item of items) {
    if (selected && !match(item) && !item.uses.some(match)) continue;
    const projects = new Map(
      item.uses.map((use) => [use.projectId, use.projectName]),
    );
    if (!selected) {
      if (projectId && !projects.has(projectId)) continue;
      if (type && type !== itemTypeLabel(item)) continue;
      if (filter === "workshop" && !workshopListed(item)) continue;
      if (filter === "unused" && projects.size !== 0) continue;
      if (filter === "one" && projects.size !== 1) continue;
      if (filter === "multiple" && projects.size < 2) continue;
      if (filter === "repeated" && !repeated.has(itemNameKey(item.name)))
        continue;
      if (terms.length) {
        const text = itemNameKey(
          [
            item.part_number,
            item.name,
            item.short_name,
            workshopListed(item) ? "Workshop" : "",
            item.productName,
            item.familyName,
            item.manufacturer,
            item.mpn && "MPN " + item.mpn,
            itemTypeLabel(item),
            item.kind,
            item.variant?.label,
            item.variant?.original?.part_number,
            item.sourceProjectName,
            ...item.uses.map(projectName),
          ].join(" "),
        );
        if (!terms.every((term) => text.includes(term))) continue;
      }
    }
    const labels = [...projects.values()].sort(compare);
    rows.push({
      item,
      number: item.part_number,
      name: item.name,
      type: itemTypeLabel(item),
      revision: item.revision_level || 1,
      where: labels.join(", ") || "No project",
      ...onHand(item),
    });
  }
  return rows;
}

export function sortDirectory(rows, column, descending = false) {
  const direction = descending ? -1 : 1;
  return rows.sort((a, b) => {
    // Keep mixed units and untracked items after sortable on-hand balances.
    if (column === "qty" && (a.qty === null) !== (b.qty === null))
      return a.qty === null ? 1 : -1;
    // Manufacturer references are separate from assigned item numbers.
    if (column === "number" && catalogOnly(a.item) !== catalogOnly(b.item))
      return catalogOnly(a.item) ? 1 : -1;
    const order =
      column === "qty" || column === "revision"
        ? a[column] - b[column]
        : compare(a[column], b[column]);
    return (
      direction * order ||
      compare(a.number, b.number) ||
      compare(a.name, b.name)
    );
  });
}
