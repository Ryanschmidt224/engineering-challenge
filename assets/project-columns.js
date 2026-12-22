import {
  catalogSizing,
  fieldChoices,
  revealColumn,
} from "./catalog-columns.js";
import { enableColumnOrder } from "./catalog-column-order.js";
import { node } from "./workshop-ui.js";

export const projectFields = [
  ["project_number", "Project number", "number_asc", "number_desc"],
  ["name", "Project", "name_asc", "name_desc"],
  ["owner_name", "Owner", "owner_asc", "owner_desc"],
  ["category", "Category", "category_asc", "category_desc"],
  ["prefix", "Part prefix", "prefix_asc", "prefix_desc"],
  ["description", "Description", "description_asc", "description_desc"],
  ["modified_at", "Date modified", "modified_asc", "modified_desc"],
  ["created_at", "Date created", "oldest", "newest"],
  ["size_bytes", "Size", "size_asc", "size_desc"],
  ["part_qty", "Part qty", "qty_asc", "qty_desc"],
  ["unique_parts", "Unique parts", "unique_asc", "unique_desc"],
];
const identity = ["project_number", "name"];
const defaults = [
  ...identity,
  "category",
  "modified_at",
  "created_at",
  "size_bytes",
  "part_qty",
];
const widths = {
  project_number: 160,
  name: 290,
  category: 176,
  owner_name: 160,
  prefix: 120,
  description: 262,
  modified_at: 150,
  created_at: 150,
  size_bytes: 92,
  part_qty: 105,
  unique_parts: 146,
};
const compact = {
  project_number: 149,
  name: 174,
  category: 132,
  owner_name: 130,
  modified_at: 136,
  created_at: 124,
  size_bytes: 69,
  part_qty: 91,
  unique_parts: 135,
};

function cellWidth(cell, key, pen) {
  const label = cell.querySelector(".project-catalog-link");
  if (!label) return pen.measureText(cell.textContent).width + 25;
  const caption = cell.querySelector(".muted");
  const title = pen.measureText(label.textContent).width;
  const owner = caption ? pen.measureText(caption.textContent).width : 0;
  return (
    30 +
    (cell.closest('[data-view="list"]') && owner
      ? title + owner + 8
      : Math.max(title, owner))
  );
}

export function projectColumns({ list, table, team, saved, render, remember }) {
  const { button } = window.BSUI;
  const fields = new Map(projectFields.map((field) => [field[0], field]));
  const valid = (keys) =>
    Array.isArray(keys) ? keys.filter((k) => fields.has(k)) : [];
  // Retain hidden fields in the order, including Owner while Team is off.
  let order = [...new Set([...valid(saved?.order), ...fields.keys()])];
  let visible = new Set(valid(saved?.visible));
  if (!identity.some((key) => visible.has(key))) visible = new Set(defaults);
  // Keep the original owner subtitle until the user configures Owner.
  let ownerCaption = saved?.ownerCaption !== false;
  const prefs = {
    widths: Object.fromEntries(
      [...fields.keys()]
        .filter((key) => Number.isFinite(saved?.widths?.[key]))
        .map((key) => [key, saved.widths[key]]),
    ),
  };
  const available = () =>
    order
      .filter((key) => team || key !== "owner_name")
      .map((key) => fields.get(key));
  const selected = () => available().filter(([key]) => visible.has(key));
  const sizing = catalogSizing(table, prefs, remember, {
    viewport: list,
    widths,
    compact,
    cellWidth,
    minWidth: (key) =>
      key === "name" || (key === "project_number" && !visible.has("name"))
        ? 115
        : 68,
  });
  const toggle = button("Columns", () => show(panel.hidden));
  const panel = node("div", "", "item-options");
  panel.id = "project-columns-panel";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Show columns");
  toggle.setAttribute("aria-controls", panel.id);
  const choices = node("div", "", "item-options-choices");
  const actions = node("div", "", "item-options-actions");
  const hint = node(
    "span",
    "Drag headers to reorder. Drag a divider to resize. Double-click to fit.",
    "muted",
  );
  const fit = button("Fit all", sizing.fitAll, { variant: "quiet" });
  const restore = button(
    "Restore defaults",
    () => {
      order = [...fields.keys()];
      visible = new Set(defaults);
      ownerCaption = true;
      prefs.widths = {};
      refreshChoices();
      render();
    },
    { variant: "quiet" },
  );
  actions.append(
    hint,
    fit,
    restore,
    button("Done", close, { variant: "primary" }),
  );
  panel.append(node("strong", "Show columns"), choices, actions);
  function show(open) {
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
  }
  function close() {
    show(false);
    toggle.focus();
  }
  panel.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };
  function refreshChoices() {
    fieldChoices(
      choices,
      available(),
      visible,
      (key) => {
        if (key === "owner_name") ownerCaption = false;
        render();
      },
      identity,
    );
  }
  refreshChoices();
  show(false);
  return {
    toggle,
    panel,
    selected,
    get showOwnerCaption() {
      return team && ownerCaption && !visible.has("owner_name");
    },
    customColumns: () =>
      !ownerCaption ||
      visible.size !== defaults.length ||
      defaults.some((key) => !visible.has(key)) ||
      [...fields.keys()].some((key, i) => order[i] !== key),
    settings: () => ({
      order,
      visible: [...visible],
      widths: prefs.widths,
      ownerCaption,
    }),
    update(tiles, hasRows) {
      hint.hidden = fit.hidden = tiles;
      fit.disabled = !hasRows;
    },
    attach(head, columns) {
      sizing.setup(columns);
      enableColumnOrder(head, (from, to) => {
        const key = columns[from][0],
          index = order.indexOf(columns[to][0]);
        order.splice(order.indexOf(key), 1);
        order.splice(index, 0, key);
        const left = list.scrollLeft,
          top = list.scrollTop;
        refreshChoices();
        render();
        list.scrollLeft = left;
        list.scrollTop = top;
        const moved = head.cells[to];
        moved.querySelector("button").focus({ preventScroll: true });
        revealColumn(list, moved);
      });
    },
  };
}
