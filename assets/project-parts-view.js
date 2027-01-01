// Parts Management controls shared by the project and subassembly BOMs.
import { readPreference, savePreference } from "./browser-preferences.js";
import { button, section } from "./ui.js";
import { partLabel } from "./project-presentation.js";
import { projectLabel } from "./project-identity.js";
import {
  projectStatusChoices,
  projectNumberKey,
} from "./project-item-model.js";
import { node, field, checkbox } from "./workshop-ui.js";
import { stockColumns } from "./project-bom-inventory.js";
import { resetBOMColumns } from "./project-bom-columns.js";

const optional = [
  "Status",
  "Used in",
  "Type",
  "Source",
  "Specifications",
  "Manufacturer",
  "Mfr. part number",
  ...stockColumns,
  "Needs attention",
  "Actions",
];
const preferences = "bs-project-bom-columns-v1";
const defaults = {
  query: "",
  status: "all",
  kind: "all",
  long: false,
  sort: "number",
  grouping: "none",
};
const extraKinds = ["tool", "document", "code"];
const categories = [
  ["all", "All types"],
  ["assembly", "Subassemblies"],
  ["part", "Components"],
  ["tool", "Tools"],
  ["document", "Documents"],
  ["code", "Software"],
];

export function partsToolbar(
  body,
  session,
  render,
  { inventory, purchasing, production },
) {
  const bar = node("div", "", "project-bom-toolbar"),
    scope = node("select", "", "ui-control"),
    count = node("span", "", "muted"),
    filters = node("div", "", "project-bom-options"),
    columns = node("div", "", "project-bom-options");
  const select = (value, label) =>
    Object.assign(node("option", label), { value });
  scope.setAttribute("aria-label", "Parts to show");
  scope.append(select("bom", "BOM parts"), select("all", "All parts"));
  scope.value = session.scope;
  count.setAttribute("aria-live", "polite");
  const saved = readPreference(preferences);
  const options = (session.filters ??= { ...defaults });
  const selected = new Set(
    Array.isArray(saved?.columns)
      ? saved.columns
          .map((label) => (label === "Item type" ? "Type" : label))
          .filter((label) => optional.includes(label))
      : [],
  );
  // Keep saved stock columns when editing unrelated preferences while hidden.
  const available = (label) =>
    !stockColumns.includes(label) ||
    (inventory &&
      (label !== "On order" || purchasing) &&
      (label !== "In production" || production));
  let photos = saved?.photos === true;
  const names = () => [
    "Part number",
    ...(photos ? ["Photo"] : []),
    "Name",
    "Total quantity",
    "Unit",
    ...[...selected].filter(available),
  ];
  const refresh = () => render(names(), { ...options, scope: session.scope });
  const photoToggle = button(
    "",
    () => {
      photos = !photos;
      save();
    },
    { small: true },
  );
  function syncPhoto() {
    photoToggle.textContent = photos ? "Hide photos" : "Show photos";
    photoToggle.setAttribute("aria-pressed", String(photos));
    photoToggle.classList.toggle("ui-button--primary", photos);
  }
  function save() {
    syncPhoto();
    savePreference(preferences, { columns: [...selected], photos });
    refresh();
  }
  syncPhoto();
  function opener(label, panel) {
    const toggle = button(
      label,
      () => togglePanel(panel.hidden ? panel : null),
      { small: true },
    );
    panel.id = "bom-" + crypto.randomUUID();
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", label + " options");
    toggle.setAttribute("aria-controls", panel.id);
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close(toggle);
    });
    return toggle;
  }
  const filterButton = opener("Filters", filters),
    columnsButton = opener("Columns", columns);
  function togglePanel(active) {
    for (const [toggle, panel] of [
      [filterButton, filters],
      [columnsButton, columns],
    ]) {
      panel.hidden = active !== panel;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
    }
  }
  function close(toggle) {
    togglePanel(null);
    toggle.focus({ preventScroll: true });
  }
  function foot(toggle, label, reset) {
    const actions = node("div", "", "project-bom-actions");
    actions.append(
      button(label, reset, { small: true, variant: "quiet" }),
      button("Done", () => close(toggle), { small: true, variant: "primary" }),
    );
    return actions;
  }
  const choices = node("div", "", "project-bom-choices");
  for (const label of optional.filter(available))
    choices.append(
      checkbox(label, selected.has(label), (checked) => {
        if (checked) selected.add(label);
        else selected.delete(label);
        save();
      }),
    );
  columns.append(
    choices,
    node(
      "p",
      "Drag a heading to move it. Drag a divider to resize the column, or double-click the divider to reset its width.",
      "muted",
    ),
    foot(columnsButton, "Restore defaults", () => {
      for (const label of selected)
        if (available(label)) selected.delete(label);
      for (const input of choices.querySelectorAll("input"))
        input.checked = false;
      resetBOMColumns();
      photos = false;
      save();
    }),
  );

  function filterFields() {
    const fields = node("div", "", "project-bom-filters");
    const change = (key) => (value) => {
      options[key] = value;
      if (key === "kind" && extraKinds.includes(value))
        session.scope = scope.value = "all";
      refresh();
    };
    const choice = (label, key, entries) =>
      field(label, options[key], change(key), {
        options: entries.map(([value, label]) => ({ value, label })),
      });
    fields.append(
      field("Search parts", options.query, change("query"), {
        type: "search",
        placeholder: "Part number, name, specs…",
      }),
      field("Status", options.status, change("status"), {
        options: [
          { value: "all", label: "All statuses" },
          ...projectStatusChoices,
        ],
      }),
      choice("Type", "kind", categories),
      choice("Sort parts", "sort", [
        ["number", "Part number"],
        ["name", "Name A–Z"],
      ]),
      choice("BOM grouping", "grouping", [
        ["none", "Part number"],
        ["type", "Subassemblies and parts"],
      ]),
      checkbox("Names over 20 characters", options.long, change("long")),
    );
    filters.replaceChildren(
      fields,
      foot(filterButton, "Clear", () => {
        Object.assign(options, defaults);
        filterFields();
        refresh();
      }),
    );
  }
  filterFields();
  scope.onchange = () => {
    session.scope = scope.value;
    if (session.scope === "bom" && extraKinds.includes(options.kind)) {
      options.kind = "all";
      filterFields();
    }
    refresh();
  };
  const tools = node("div", "", "project-bom-buttons");
  tools.append(filterButton, photoToggle, columnsButton);
  bar.append(scope, count, tools);
  togglePanel(null);
  body.append(bar, filters, columns);
  function updateCount(n, total, bom) {
    const filtered = n !== total;
    count.textContent =
      (filtered ? n + " of " + total : String(n)) +
      (total === 1 ? " item" : " items") +
      (session.scope === "all" ? " · " + bom + " on BOM" : "");
    filterButton.classList.toggle(
      "is-filtered",
      Object.keys(defaults).some((key) => options[key] !== defaults[key]),
    );
  }
  return { refresh, updateCount };
}

export function reservedNumbers(state, tree) {
  const reserved = section({
    title: "Reserved part numbers",
    role: "reserved-numbers",
  });
  let numberQuery = "";
  const result = node("p");
  reserved.body.append(
    node(
      "p",
      "Search all your projects. Archived items and former numbers stay reserved for the same part. Capitalization and leading zeros in the final digits do not affect the search.",
    ),
    field(
      "Find reserved number",
      "",
      (value) => {
        numberQuery = value;
        showReserved();
      },
      { type: "search" },
    ),
    result,
  );
  function showReserved() {
    const match = (state.part_numbers || state.items).filter(
      (item) =>
        projectNumberKey(item.part_number) ===
        projectNumberKey(numberQuery.trim()),
    );
    result.textContent = !numberQuery.trim()
      ? "Enter a complete part number."
      : match.length
        ? match
            .map((reservation) => {
              const local =
                !reservation.project_id ||
                reservation.project_id === state.project.id;
              const item = local
                ? state.items.find((item) => item.id === reservation.id)
                : null;
              const number = item?.part_number ?? reservation.current_number;
              const active = item
                ? state.occurrences.some(
                    (row) => row.item_id === item.id && tree.active(row),
                  )
                : reservation.active;
              return [
                partLabel(reservation, item?.name ?? reservation.name),
                reservation.part_number !== number &&
                  "Former number; now " + number,
                active ? "Active" : "Archived; number reserved",
                reservation.library_space
                  ? "Parts"
                  : projectLabel(
                      local
                        ? state.project
                        : {
                            name: reservation.project_name,
                            project_number: reservation.project_number,
                          },
                    ),
              ]
                .filter(Boolean)
                .join(" · ");
            })
            .join("\n")
        : "This number is not reserved.";
  }
  showReserved();
  return reserved.root;
}
