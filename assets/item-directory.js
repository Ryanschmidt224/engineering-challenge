import { revisionLetter } from "./project-presentation.js";
export { asAssembly } from "./project-identity.js";
import { asAssembly, itemNameKey } from "./project-identity.js";
import { itemTypeLabel } from "./system-labels.js";

export const itemColumns = [
  ["number", "Part number"],
  ["name", "Name"],
  ["owner", "Engineering owner"],
  ["mfg", "Manufacturing owner"],
  ["type", "Type"],
  ["revision", "Latest rev"],
  ["qty", "Qty"],
  ["available", "Available"],
  ["where", "Where used"],
  ["collections", "Collections"],
  ["committed", "Committed"],
  ["producing", "In production"],
  ["openOrders", "Open work orders"],
  ["bin", "Bin"],
  ["manufacturer", "Manufacturer"],
  ["mpn", "MPN"],
];

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const compare = names.compare;
const format = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 });

// One inventory balance per unit, independent of where an item is placed.
// A missing balance means untracked. Zero means an empty, tracked bin.
function balance(item, field = "quantity") {
  const stock = item.balances || item.stock;
  const empty = { qty: null, quantity: "—" };
  if (item.kind === "code" || item.kind === "document" || !stock?.length)
    return empty;
  const totals = new Map();
  for (const entry of stock) {
    const { unit = "pcs" } = entry,
      quantity = entry[field];
    if (!Number.isFinite(quantity)) return empty;
    totals.set(unit, (totals.get(unit) || 0) + Math.round(quantity * 10000));
  }
  const groups = [...totals]
    .map(([unit, n]) => [unit, n / 10000])
    .sort(([left], [right]) => compare(left, right));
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

// A promoted part may have lost its last component. Keep the stored
// engineering type for writes while showing its current role in the directory.
function directoryType(item) {
  if (asAssembly(item)) return "Assembly";
  return itemTypeLabel(
    item.is_assembly ? { ...item, is_assembly: false } : item,
  );
}
export function directoryRows(
  items,
  {
    projectId = "",
    filter = "",
    type = "",
    scope = "",
    owner = "",
    mfg = "",
    stock = "",
    rev = "",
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
    // Standalone assemblies share storage. Group uses by the real parent
    // instead so two different assemblies never collapse into one row.
    const projects = new Map(
      item.uses.map((use) => [
        use.parentPartId ? "part:" + use.parentPartId : use.projectId,
        use.projectName,
      ]),
    );
    const revisionLabel =
      item.development?.revision ??
      (catalogOnly(item)
        ? String(item.revision_level)
        : revisionLetter(item.revision_level || 1));
    if (!selected) {
      if (owner && owner !== (item.owner?.id || "unassigned")) continue;
      if (mfg && mfg !== (item.mfg?.id || "unassigned")) continue;
      if (rev && rev !== revisionLabel) continue;
      if (scope === "unused" && projects.size !== 0) continue;
      if (scope === "one" && projects.size !== 1) continue;
      if (scope === "multiple" && projects.size < 2) continue;
      if (stock) {
        const bins = item.balances || item.stock;
        const status = !bins?.length
          ? "untracked"
          : bins.some((s) => s.quantity > 0)
            ? "in"
            : "empty";
        if (stock !== status) continue;
      }
      if (projectId && !projects.has(projectId)) continue;
      if (
        type &&
        (type === "Subassembly"
          ? "Assembly"
          : type === "Part"
            ? "Component"
            : type) !== directoryType(item)
      )
        continue;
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
            workshopListed(item) ? "Catalog Workshop" : "",
            item.productName,
            item.familyName,
            item.manufacturer,
            item.owner?.name,
            item.mfg?.name,
            item.bin,
            item.mpn && "MPN " + item.mpn,
            directoryType(item),
            item.kind,
            item.variant?.label,
            item.variant?.original?.part_number,
            item.sourceProjectName,
            item.development?.space,
            item.development?.revision,
            item.development?.material,
            ...item.uses.map(projectName),
          ].join(" "),
        );
        if (!terms.every((term) => text.includes(term))) continue;
      }
    }
    const labels = [...projects.values()].sort(compare);
    const available = balance(item, "available"),
      committed = balance(item, "committed"),
      producing = balance(item, "producing");
    rows.push({
      item,
      number: item.part_number,
      name: item.name,
      type: directoryType(item),
      revision: item.revision_level || 1,
      where: labels.join(", ") || "No assembly",
      ...balance(item),
      revisionLabel,
      owner: item.owner?.name || "",
      mfg: item.mfg?.name || "",
      bin: item.bin || "",
      manufacturer: item.manufacturer || "",
      material: item.development?.material || "",
      mpn: item.mpn || "",
      available: available.qty,
      committed: committed.qty,
      producing: producing.qty,
      openOrders: item.openOrders ?? null,
      availableLabel: available.quantity,
      committedLabel: committed.quantity,
      producingLabel: producing.quantity,
    });
  }
  return rows;
}

export function sortDirectory(rows, column, descending = false) {
  const direction = descending ? -1 : 1;
  const numeric = [
    "qty",
    "available",
    "committed",
    "producing",
    "openOrders",
    "revision",
  ].includes(column);
  return rows.sort((a, b) => {
    // Keep mixed units and untracked items after sortable on-hand balances.
    const emptyA = a[column] === null || a[column] === "",
      emptyB = b[column] === null || b[column] === "";
    if (emptyA !== emptyB) return emptyA ? 1 : -1;
    // Manufacturer references are separate from assigned item numbers.
    if (column === "number" && catalogOnly(a.item) !== catalogOnly(b.item))
      return catalogOnly(a.item) ? 1 : -1;
    const order = numeric
      ? a[column] - b[column]
      : compare(a[column], b[column]);
    return (
      direction * order ||
      compare(a.number, b.number) ||
      compare(a.name, b.name)
    );
  });
}
