import { projectBOM, projectTree } from "./project-tree-model.js";
import {
  hasManufacturerFields,
  itemSupply,
  partSourceLabel,
} from "./project-sourcing.js";

const order = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
const byNumber = (a, b) =>
  order.compare(a.item.part_number, b.item.part_number);
const byName = (a, b) =>
  order.compare(a.item.name, b.item.name) || byNumber(a, b);

// Non-BOM items may still have placements. Never split software by legacy units.
function extraRows(tree, placements) {
  const grouped = new Map();
  for (const placement of placements) {
    const item = tree.definitions.get(placement.item_id);
    if (!item.is_tool && item.kind === "part") continue;
    const unit = item.kind === "code" ? "" : placement.unit,
      key = item.id + "\0" + unit;
    if (!grouped.has(key))
      grouped.set(key, { item, unit, quantity: null, placements: [] });
    grouped.get(key).placements.push(placement.id);
  }
  return grouped.values();
}

function usage(tree, id) {
  const placement = tree.placements.get(id),
    parent = tree.placements.get(placement.parent_id);
  return {
    placement,
    location: parent
      ? tree
          .path(parent)
          .map((part) => part.name)
          .join(" / ")
      : "Top level",
    // Quantities may be zero, so division by the local quantity is unsafe.
    multiplier: parent ? tree.total(parent) : 1,
    total: tree.total(placement),
  };
}

function parentLabel(tree, uses) {
  const parents = new Set(
    uses.map(({ placement }) => placement.parent_id || null),
  );
  if (parents.size > 1)
    return parents.size + (parents.has(null) ? " locations" : " assemblies");
  const parent = tree.placements.get(uses[0].placement.parent_id);
  return parent ? tree.definitions.get(parent.item_id).name : "Top level";
}

function describe(row, tree, selection, purchasing) {
  const { item } = row,
    fields = item.fields || {},
    uses = row.placements.map((id) => usage(tree, id)),
    status = uses[0].placement.build_status,
    showManufacturer = hasManufacturerFields(item, selection);
  return {
    ...row,
    material: row.quantity !== null,
    productId: selection?.product_id || null,
    category: item.is_tool ? "tool" : item.is_assembly ? "assembly" : item.kind,
    status: uses.every(({ placement }) => placement.build_status === status)
      ? status
      : "mixed",
    source:
      item.kind === "part" && !item.is_assembly
        ? partSourceLabel(
            { ...fields, supply: itemSupply(item, selection) },
            purchasing,
          )
        : "",
    manufacturer: showManufacturer ? fields.manufacturer || "" : "",
    mpn: showManufacturer ? fields.mpn || "" : "",
    specifications: (fields.specs || [])
      .map(
        (spec) =>
          spec.label +
          ": " +
          (spec.value ?? "Not set") +
          (spec.unit ? " " + spec.unit : ""),
      )
      .join("; "),
    attention: uses.some(({ placement }) => placement.attention),
    usedIn: parentLabel(tree, uses),
    uses,
  };
}

export function bomModel(
  { items, occurrences, selections = [] },
  scope = null,
  { purchasing = true } = {},
) {
  const tree = projectTree(items, occurrences),
    selected = new Map(selections.map((entry) => [entry.id, entry])),
    placements = scope ? tree.subtree(scope) : occurrences.filter(tree.active),
    rows = [
      ...projectBOM(items, occurrences, scope),
      ...extraRows(tree, placements),
    ].map((row) => describe(row, tree, selected.get(row.item.id), purchasing));
  return { tree, rows: rows.sort(byNumber) };
}

function matches({ item, specifications }, terms) {
  const fields = item.fields || {},
    text = [
      item.part_number,
      item.name,
      item.short_name,
      fields.manufacturer,
      fields.mpn,
      fields.description,
      specifications,
    ]
      .join(" ")
      .toLowerCase();
  return terms.every((term) => text.includes(term));
}

// Filters select whole rows. Selecting a status must not change the required
// total or hide the other placements of a part used in multiple assemblies.
export function filterBOM(
  rows,
  {
    scope = "bom",
    query = "",
    status = "all",
    kind = "all",
    long = false,
    sort = "number",
  } = {},
) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows
    .filter(
      (row) =>
        (scope === "all" || row.material) &&
        (kind === "all" || row.category === kind) &&
        (status === "all" ||
          row.status === status ||
          row.uses.some(
            ({ placement }) => placement.build_status === status,
          )) &&
        (!long || row.item.name.length > 20) &&
        (!terms.length || matches(row, terms)),
    )
    .sort(sort === "name" ? byName : byNumber);
}

// Stock used to make a modification is not an additional assembly position.
export function modificationInputs(rows) {
  const groups = new Map();
  for (const { item, quantity, unit } of rows) {
    const original = item.fields?.variant?.original;
    if (!original || !quantity) continue;
    const key = JSON.stringify([
      original.projectId,
      original.itemId,
      original.part_number,
      original.revision_level,
      unit,
    ]);
    if (!groups.has(key)) groups.set(key, { original, unit, quantity: 0 });
    groups.get(key).quantity += quantity;
  }
  return [...groups.values()];
}
