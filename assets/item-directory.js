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

// BOM quantities are per placement multiplied by parent quantities. Do not
// combine dissimilar units, or count a library record as demand for one part.
function quantities(item, uses) {
  if (item.kind === "code" || item.kind === "document")
    return { qty: null, quantity: "—" };
  const totals = new Map();
  for (const use of uses) {
    const unit = use.unit || "pcs";
    const value = use.effectiveQuantity ?? use.quantity;
    if (!Number.isFinite(value)) return { qty: null, quantity: "—" };
    totals.set(unit, (totals.get(unit) || 0) + value);
  }
  if (!totals.size) return { qty: 0, quantity: "0" };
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

export function directoryRows(
  items,
  {
    projectId = "",
    filter = "",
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
    row.itemId === selected.itemId && row.projectId === selected.projectId;
  const terms = itemNameKey(search).split(" ").filter(Boolean);
  const rows = [];
  for (const item of items) {
    if (selected && !match(item) && !item.uses.some(match)) continue;
    const projects = new Map(
      item.uses.map((use) => [use.projectId, use.projectName]),
    );
    if (!selected) {
      if (projectId && !projects.has(projectId)) continue;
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
    const uses =
      selected || !projectId
        ? item.uses
        : item.uses.filter((use) => use.projectId === projectId);
    const labels = [...projects.values()].sort(compare);
    rows.push({
      item,
      uses,
      number: item.part_number,
      name: item.name,
      type: itemTypeLabel(item),
      revision: item.revision_level || 1,
      where: labels.join(", ") || "No project",
      ...quantities(item, uses),
    });
  }
  return rows;
}

export function sortDirectory(rows, column, descending = false) {
  const direction = descending ? -1 : 1;
  return rows.sort((a, b) => {
    // Keep mixed units and non-physical items after sortable numeric totals.
    if (column === "qty" && (a.qty === null) !== (b.qty === null))
      return a.qty === null ? 1 : -1;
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
