import { revisionLetter } from "./project-presentation.js";
import { dataTable } from "./data-table.js";
import { node } from "./workshop-ui.js";
import { systemLabel, itemTypeLabel } from "./system-labels.js";
import { attentionNoteButton } from "./project-attention.js";
import { attentionFlag } from "./attention-ui.js";
import { editItem } from "./project-editors.js";
import {
  bomModel,
  filterBOM,
  modificationInputs,
} from "./project-bom-model.js";
import { orderBOMColumns, setupBOMColumns } from "./project-bom-columns.js";
import { bomInventory, inventoryLink } from "./project-bom-inventory.js";
import { bomPhotos } from "./project-bom-photos.js";
import { partsToolbar, reservedNumbers } from "./project-parts-view.js";
import { featureVisibility } from "./feature-visibility.js";

const button = (...args) => window.BSUI.button(...args);
function groupsFor(rows, grouping) {
  if (grouping !== "type") return [["", rows]];
  return [
    ["Subassemblies", rows.filter((row) => row.category === "assembly")],
    ["Parts", rows.filter((row) => row.category === "part")],
    ["Other items", rows.filter((row) => !row.material)],
  ].filter(([, list]) => list.length);
}
function attention(ctx, uses) {
  const flagged = uses.filter((use) => use.placement.attention);
  if (!flagged.length) return "No";
  const mark = node("span", "", "attention-indicator");
  mark.append(attentionFlag());
  const notes = flagged.filter((use) => use.placement.attention_note);
  if (notes.length)
    mark.append(
      attentionNoteButton(ctx, () =>
        notes
          .map(
            ({ placement, location }) =>
              (uses.length === 1 ? "" : location + " — ") +
              placement.attention_note,
          )
          .join("\n"),
      ),
    );
  return mark;
}
function editUsage(ctx, item, placement) {
  return button(
    "Edit",
    () =>
      editItem(
        { ...ctx, itemId: item.id, occurrenceId: placement.id },
        item,
        placement,
      ),
    { small: true },
  );
}

function usages(ctx, row, inventory) {
  const box = node("div", "", "project-bom-usages");
  for (const use of row.uses) {
    const { placement, location, multiplier, total } = use,
      line = node("div", "", "project-bom-usage"),
      link = button(
        location,
        () => ctx.navigate(ctx.projectId, row.item.id, "part", placement.id),
        { small: true, variant: "quiet" },
      ),
      qty =
        row.item.kind === "code"
          ? ""
          : placement.quantity + " " + placement.unit;
    line.dataset.bomUsage = placement.id;
    link.title = "Open " + row.item.part_number + " in " + location;
    line.append(
      link,
      node(
        "span",
        row.material && multiplier !== 1
          ? qty + " × " + multiplier + " = " + total + " " + row.unit
          : qty,
      ),
      node("span", systemLabel(placement.build_status)),
    );
    const actions = node("div", "", "project-bom-usage-actions");
    if (placement.attention) actions.append(attention(ctx, [use]));
    actions.append(editUsage(ctx, row.item, placement));
    line.append(actions);
    box.append(line);
  }
  if (inventory && row.material) box.append(inventoryLink(ctx.projectId, row));
  return box;
}
function specifications(text) {
  if (!text) return "—";
  const details = node("details", "", "ui-table-details");
  const preview = node("summary", text, "project-specification-preview");
  details.append(preview);
  return details;
}
function addRow(ctx, table, labels, row, expanded, photo, inventory) {
  const item = row.item,
    stock = inventory?.cells(row),
    key = item.id + "\0" + row.unit;
  const number = button(item.part_number, toggle, {
      variant: "quiet",
      small: true,
      className: "project-bom-number",
    }),
    name = button(
      item.name,
      () => ctx.navigate(ctx.projectId, item.id, "part", row.placements[0]),
      { variant: "quiet", small: true, className: "project-bom-name" },
    );
  number.setAttribute("aria-label", "Show usage for " + item.part_number);
  number.title =
    inventory && row.material
      ? "Show locations, quantities, inventory and editing controls"
      : "Show locations and editing controls";
  name.setAttribute("aria-label", "Open " + item.name);
  let detail;
  function toggle() {
    if (detail) {
      detail.remove();
      detail = null;
      expanded.delete(key);
    } else {
      detail = node("tr", "", "project-bom-detail");
      const cell = detail.insertCell();
      cell.colSpan = labels.length;
      cell.append(usages(ctx, row, inventory));
      line.after(detail);
      expanded.add(key);
    }
    number.setAttribute("aria-expanded", String(!!detail));
  }
  function value(label) {
    switch (label) {
      case "Part number":
        return number;
      case "Photo":
        return photo(row);
      case "Name": {
        if (row.material) return name;
        const other = node("div", "", "project-bom-extra");
        other.append(
          name,
          node("small", itemTypeLabel(item) + " · Off BOM", "muted"),
        );
        return other;
      }
      case "Total quantity":
        return row.quantity ?? "—";
      case "Unit":
        return row.material ? row.unit : "—";
      case "On hand":
      case "Reserved":
      case "Available":
      case "In production":
      case "On order":
      case "Shortage":
        return stock?.[label] ?? "—";
      case "Status":
        return row.status === "mixed" ? "Mixed" : systemLabel(row.status);
      case "Used in":
        return row.usedIn;
      case "Item type":
        return itemTypeLabel(item);
      case "Source":
        return row.source || "—";
      case "Specifications":
        return specifications(row.specifications);
      case "Manufacturer":
        return row.manufacturer || "—";
      case "Mfr. part number":
        return row.mpn || "—";
      case "Needs attention":
        return attention(ctx, row.uses);
      case "Actions": {
        const action =
          row.uses.length === 1
            ? editUsage(ctx, item, row.uses[0].placement)
            : button("Locations", toggle, { small: true });
        if (!inventory || !row.material) return action;
        const actions = node("div", "", "project-bom-extra");
        actions.append(action, inventoryLink(ctx.projectId, row));
        return actions;
      }
    }
  }
  const line = table.append(labels.map(value));
  for (const cell of line.cells) cell.dataset.column = labels[cell.cellIndex];
  number.setAttribute("aria-expanded", "false");
  if (expanded.has(key)) toggle();
}

export function renderProjectBOM(ctx, main, scope, session) {
  const state = ctx.client.state,
    features = featureVisibility(),
    { tree, rows } = bomModel(state, scope, features),
    section = window.BSUI.section({
      title: scope ? "Subassembly BOM" : "Project BOM",
      role: "project-bom",
      open: true,
    }),
    expanded = (session.expanded ??= new Set()),
    materialCount = rows.filter((row) => row.material).length,
    toolbar = partsToolbar(section.body, session, render, features),
    inventory = features.inventory
      ? bomInventory(ctx.projectId, features)
      : null,
    area = node("div", "", "project-bom-grid");
  if (scope)
    section.aside.textContent = tree
      .path(tree.placements.get(scope))
      .at(-1).name;
  if (inventory) section.body.append(inventory.note);
  section.body.append(area);
  main.append(section.root, reservedNumbers(state, tree));
  function render(selected, filters) {
    const labels = orderBOMColumns(selected),
      filtered = filterBOM(rows, filters),
      groups = groupsFor(filtered, filters.grouping),
      photo = labels.includes("Photo")
        ? bomPhotos(
            ctx,
            groups.flatMap(([, list]) => list),
          )
        : null,
      table = dataTable("Bill of materials", labels, { striped: true });
    inventory?.configure(labels, filtered);
    const element = table.body.closest("table");
    for (const th of element.tHead.rows[0].cells)
      th.dataset.column = labels[th.cellIndex];
    for (const [heading, group] of groups) {
      if (heading) {
        const th = node("th", heading);
        th.colSpan = labels.length;
        th.scope = "rowgroup";
        table.body.insertRow().append(th);
      }
      for (const row of group)
        addRow(ctx, table, labels, row, expanded, photo, inventory);
    }
    const scroll = area.firstElementChild?.scrollLeft || 0;
    area.replaceChildren(table.root);
    const inputs = modificationInputs(filtered);
    if (features.production && inputs.length) {
      const note = node("div", "", "ui-section__actions");
      note.append(node("strong", "Modification inputs"));
      for (const { original, quantity, unit } of inputs)
        note.append(
          node(
            "span",
            original.part_number +
              " Rev " +
              revisionLetter(original.revision_level) +
              " × " +
              Number(quantity.toPrecision(12)) +
              " " +
              unit,
          ),
        );
      note.append(
        node(
          "span",
          "For work orders only. Excluded from assembly totals.",
          "muted",
        ),
      );
      area.append(note);
    }
    setupBOMColumns(element, { onReorder: toolbar.refresh });
    table.root.scrollLeft = scroll;
    if (!filtered.length)
      area.append(node("p", "No items match this view.", "muted"));
    toolbar.updateCount(
      filtered.length,
      filters.scope === "all" ? rows.length : materialCount,
      materialCount,
    );
  }
  toolbar.refresh();
}
