import { contextMenu } from "./context-menu.js";
import { toolbarIcon } from "./item-toolbar-icon.js";
import { node } from "./workshop-ui.js";
import { readPreference, savePreference } from "./browser-preferences.js";
import { itemColumns, catalogOnly } from "./item-directory.js";
import { itemSizing } from "./item-columns.js";
import { revisionLetter } from "./project-presentation.js";
import { fieldChoices } from "./catalog-columns.js";

const criteria = [
  ["owner", "Engineering owner"],
  ["mfg", "Manufacturing owner"],
  ["type", "Type"],
  ["usage", "Assembly"],
  ["collection", "Collections"],
  ["scope", "Usage"],
  ["stock", "Stock"],
  ["rev", "Latest rev"],
];
const partsDefaults = [
  "number",
  "name",
  "owner",
  "mfg",
  "type",
  "revision",
  "qty",
  "available",
  "where",
];
const stockFields = new Set([
  "qty",
  "available",
  "committed",
  "producing",
  "bin",
  "stock",
]);
const find = (id) => document.getElementById("items-" + id);
function preferences(storage, defaultColumns) {
  const prefs = readPreference(storage);
  const columns = Array.isArray(prefs?.columns)
    ? prefs.columns
    : defaultColumns;
  return {
    columns: new Set(
      columns.includes("name") || columns.includes("number")
        ? columns
        : defaultColumns,
    ),
    widths:
      prefs?.widths &&
      typeof prefs.widths === "object" &&
      !Array.isArray(prefs.widths)
        ? prefs.widths
        : {},
  };
}

export function itemPreferences(
  onFilter,
  onColumns,
  onLayout,
  development = false,
) {
  // Development and Parts share a table, but resetting one must not replace
  // the other directory's columns or saved widths.
  const storage = development
    ? "bs-development-directory-v1"
    : "bs-parts-directory-v1";
  const defaultColumns = development
    ? ["number", "name", "type", "revision", "material", "where"]
    : partsDefaults;
  const fields = [...itemColumns];
  if (development)
    fields.splice(
      fields.findIndex(([key]) => key === "where"),
      0,
      ["material", "Material"],
    );
  const prefs = preferences(storage, defaultColumns);
  function save() {
    onLayout();
    savePreference(storage, {
      columns: [...prefs.columns],
      widths: prefs.widths,
    });
  }
  const sizing = itemSizing(find("table"), prefs, save);
  let features = {};
  const available = (k) =>
    (features.inventory || !stockFields.has(k)) &&
    (features.team || !["owner", "mfg"].includes(k)) &&
    (features.production || !["producing", "openOrders"].includes(k));
  const columns = () =>
    fields.filter(([k]) => available(k) && prefs.columns.has(k));
  const gear = find("settings");
  gear.append(toolbarIcon("gear"));
  find("criteria").prepend(toolbarIcon("filter"));
  const filters = new Map();
  for (const [key, title] of criteria) {
    const control = find(key);
    const label = node("label", title);
    control.before(label);
    label.append(control);
    filters.set(key, label);
  }
  function show(id) {
    find("criteria").setAttribute("aria-expanded", id === "criteria");
    for (const key of ["columns", "criteria"])
      find(key + "-panel").hidden = key !== id;
    if (id === "columns")
      find("columns-choices").querySelector("input:enabled")?.focus();
  }
  function sync() {
    for (const [key, label] of filters) {
      label.hidden = find(key).hidden = !available(key);
      if (label.hidden) find(key).value = "";
    }
    find("qty-note").hidden = !features.inventory || !prefs.columns.has("qty");
  }
  function choices() {
    fieldChoices(
      find("columns-choices"),
      fields.filter(([key]) => available(key)),
      prefs.columns,
      () => {
        sync();
        save();
        onColumns();
      },
      ["number", "name"],
    );
  }
  let dismiss;
  gear.onclick = () => {
    if (dismiss) return dismiss();
    gear.setAttribute("aria-expanded", "true");
    dismiss = contextMenu(
      gear,
      null,
      [
        { label: "Columns", run: () => show("columns") },
        { label: "My settings", href: "/items.html?view=my-settings" },
      ],
      {
        label: "Parts settings",
        alignEnd: true,
        onClose() {
          gear.setAttribute("aria-expanded", "false");
          dismiss = null;
        },
      },
    );
  };
  for (const id of ["criteria", "columns"]) {
    const btn = id === "columns" ? gear : find(id),
      panel = find(id + "-panel");
    if (id === "criteria") btn.onclick = () => show(panel.hidden ? id : null);
    function close() {
      show(null);
      btn.focus();
    }
    find(id + "-done").onclick = close;
    panel.onkeydown = (e) => {
      if (e.key === "Escape") close();
    };
  }
  find("columns-reset").onclick = () => {
    prefs.columns = new Set(defaultColumns);
    prefs.widths = {};
    choices();
    sync();
    save();
    onColumns();
  };
  find("criteria-reset").onclick = () => {
    for (const [key] of criteria) find(key).value = "";
    onFilter();
  };
  function clear() {
    for (const [k] of criteria) find(k).value = "";
    find("search").value = "";
    onFilter();
  }
  find("clear").onclick = clear;
  find("fit").onclick = sizing.fitAll;
  for (const [k] of criteria) find(k).onchange = onFilter;
  function read() {
    const values = {};
    let count = 0;
    for (const [k] of criteria) {
      const el = find(k);
      values[k] = el.value;
      if (el.value) count++;
    }
    find("clear").hidden = !count && !find("search").value;
    find("active").textContent = count ? " (" + count + ")" : "";
    return values;
  }
  return {
    columns,
    sizing,
    restore(layout) {
      if (!layout) return;
      prefs.columns = new Set(layout.columns?.visible || defaultColumns);
      prefs.widths = { ...layout.columns?.widths };
    },
    customColumns: () =>
      prefs.columns.size !== defaultColumns.length ||
      defaultColumns.some((key) => !prefs.columns.has(key)),
    layout() {
      return { visible: [...prefs.columns], widths: prefs.widths };
    },
    read,
    clear,
    setup(items, people, visible, params) {
      features = visible;
      const choicesById = new Map(people.map((p) => [p.id, p]));
      for (const item of items)
        if (item.owner && !choicesById.has(item.owner.id))
          choicesById.set(item.owner.id, item.owner);
      for (const key of ["owner", "mfg"]) {
        const menu = find(key);
        // Leave room for search and preview on desktops using wider system
        // fonts. Each select keeps its full accessible owner label.
        menu.replaceChildren(
          new Option(key === "owner" ? "Eng. owners" : "Mfg. owners", ""),
          new Option("Unassigned", "unassigned"),
        );
        for (const p of choicesById.values())
          menu.add(
            new Option(p.name + (p.archived ? " (archived)" : ""), p.id),
          );
      }
      const rev = find("rev");
      rev.replaceChildren(new Option("All revisions", ""));
      const revisions = new Set(
        items.map(
          (item) =>
            item.development?.revision ??
            (catalogOnly(item)
              ? String(item.revision_level)
              : revisionLetter(item.revision_level || 1)),
        ),
      );
      for (const label of [...revisions].sort())
        rev.add(new Option(label, label));
      for (const [k] of criteria) {
        const control = find(k);
        control.value = params.get(k) || "";
        if (control.selectedIndex < 0) control.value = "";
      }
      if (features.team && params.get("assign") === "manufacturing")
        prefs.columns.add("mfg");
      if (features.team && params.get("assign") === "engineering")
        prefs.columns.add("owner");
      choices();
      sync();
    },
    write(params) {
      for (const [k, v] of Object.entries(read())) {
        if (v) params.set(k, v);
        else params.delete(k);
      }
    },
  };
}
