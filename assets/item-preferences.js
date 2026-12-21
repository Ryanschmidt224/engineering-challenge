import { itemColumns, catalogOnly } from "./item-directory.js";
import { itemSizing } from "./item-columns.js";
import { revisionLetter } from "./project-presentation.js";
import { checkbox } from "./workshop-ui.js";
const storage = "bs-parts-directory-v1";
const criteria = [
  ["owner", "Engineering owner"],
  ["mfg", "Manufacturing owner"],
  ["type", "Type"],
  ["usage", "Project"],
  ["scope", "Usage"],
  ["stock", "Stock"],
  ["rev", "Latest rev"],
];
const defaultFilters = ["owner", "type", "usage"];
const defaultColumns = [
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
function preferences() {
  let prefs;
  try {
    prefs = JSON.parse(localStorage.getItem(storage));
  } catch {}
  const columns = Array.isArray(prefs?.columns)
    ? prefs.columns
    : defaultColumns;
  return {
    columns: new Set(
      columns.includes("name") || columns.includes("number")
        ? columns
        : defaultColumns,
    ),
    criteria: new Set(
      Array.isArray(prefs?.criteria) ? prefs.criteria : defaultFilters,
    ),
    widths:
      prefs?.widths &&
      typeof prefs.widths === "object" &&
      !Array.isArray(prefs.widths)
        ? prefs.widths
        : {},
  };
}

export function itemPreferences(onFilter, onColumns) {
  const prefs = preferences();
  function save() {
    try {
      localStorage.setItem(
        storage,
        JSON.stringify({
          columns: [...prefs.columns],
          criteria: [...prefs.criteria],
          widths: prefs.widths,
        }),
      );
    } catch {}
  }
  const sizing = itemSizing(find("table"), prefs, save);
  let features = {};
  const available = (k) =>
    (features.inventory || !stockFields.has(k)) &&
    (features.team || !["owner", "mfg"].includes(k)) &&
    (features.production || k !== "producing");
  const columns = () =>
    itemColumns.filter(([k]) => available(k) && prefs.columns.has(k));
  const groups = [
    ["criteria", criteria, defaultFilters],
    ["columns", itemColumns, defaultColumns],
  ];
  function show(id) {
    for (const [key] of groups) {
      find(key).setAttribute("aria-expanded", key === id);
      find(key + "-panel").hidden = key !== id;
    }
  }
  function sync() {
    for (const [k] of criteria) {
      const el = find(k);
      el.hidden = !available(k) || !prefs.criteria.has(k);
      if (el.hidden) el.value = "";
    }
    find("qty-note").hidden = !features.inventory || !prefs.columns.has("qty");
  }
  function choices(id, fields) {
    const target = find(id + "-choices");
    const selected = prefs[id];
    const column = id === "columns";
    target.replaceChildren();
    const update = () => {
      // Keep a link to the part and a keyboard focus target for Show more.
      if (!column) return;
      for (const key of ["number", "name"])
        target.querySelector('[data-field="' + key + '"]').disabled =
          selected.has(key) &&
          !(selected.has("number") && selected.has("name"));
    };
    for (const [key, label] of fields) {
      if (!available(key)) continue;
      const option = checkbox(label, selected.has(key), (enabled) => {
        if (enabled) selected.add(key);
        else selected.delete(key);
        sync();
        save();
        update();
        if (column) onColumns();
        else onFilter();
      });
      option.querySelector("input").dataset.field = key;
      target.append(option);
    }
    update();
  }
  for (const [id, fields, defaults] of groups) {
    const btn = find(id),
      panel = find(id + "-panel");
    btn.onclick = () => show(panel.hidden ? id : null);
    function close() {
      show(null);
      btn.focus();
    }
    find(id + "-done").onclick = close;
    panel.onkeydown = (e) => {
      if (e.key === "Escape") close();
    };
    find(id + "-reset").onclick = () => {
      prefs[id] = new Set(defaults);
      if (id === "columns") prefs.widths = {};
      choices(id, fields);
      sync();
      save();
      if (id === "columns") onColumns();
      else clear();
    };
  }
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
        menu.replaceChildren(
          new Option(
            key === "owner"
              ? "All engineering owners"
              : "All manufacturing owners",
            "",
          ),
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
        items.map((item) =>
          catalogOnly(item)
            ? String(item.revision_level)
            : revisionLetter(item.revision_level || 1),
        ),
      );
      for (const label of [...revisions].sort())
        rev.add(new Option(label, label));
      for (const [k] of criteria) {
        const control = find(k);
        control.value = params.get(k) || "";
        if (control.selectedIndex < 0) control.value = "";
        if (control.value && available(k)) prefs.criteria.add(k);
      }
      if (features.team && params.get("assign") === "manufacturing")
        prefs.columns.add("mfg");
      if (features.team && params.get("assign") === "engineering")
        prefs.columns.add("owner");
      for (const [id, fields] of groups) choices(id, fields);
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
