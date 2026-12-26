import { organizationKey, saveOrganization } from "./part-organization.js";
import { projectLabel } from "./project-identity.js";
import { asAssembly } from "./item-directory.js";
import { itemIcon } from "./item-icon.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

const views = [
  ["all", "All parts", "part"],
  ["pinned", "Pinned", "star"],
  ["assemblies", "Assemblies", "assembly"],
  ["individual", "Individual parts", "part"],
  ["commonStock", "Common stock", "inventory"],
  ["tools", "Tools & equipment", "tool"],
];
const byId = (id) => document.getElementById(id);
const stockable = (item) =>
  !item.workspaceId && item.kind === "part" && !item.archived;
export const assemblyHref = (id) =>
  "/project.html?" + new URLSearchParams({ project: id });
export const titleOf = (item) =>
  item.workspaceId
    ? projectLabel(item)
    : [
        item.part_number && item.part_number !== "—"
          ? item.part_number
          : item.mpn,
        item.name,
      ]
        .filter(Boolean)
        .join(" · ");

// A workspace is a link to a whole build, not a second ledger or part record.
// Keep it out of owner transfers, stock controls and the ordinary item table.
export function indexedParts(items, projects, data) {
  const roots = Array.from(projects.values(), (p) => ({
    ...p,
    workspaceId: p.id,
  }));
  const records = new Map(
    [...items, ...roots]
      .map((item) => [organizationKey(item), item])
      .filter(([id]) => id),
  );
  const sets = new Map(views.map(([id]) => [id, new Set()]));
  const add = (view, list) => {
    for (const id of list) if (records.has(id)) sets.get(view).add(id);
  };
  for (const item of items) {
    const id = organizationKey(item);
    sets.get("all").add(id);
    if (asAssembly(item)) sets.get("assemblies").add(id);
    else if (item.kind === "part" && !item.is_tool)
      sets.get("individual").add(id);
    if (item.is_tool) sets.get("tools").add(id);
  }

  add("pinned", data?.pinned || []);
  add(
    "commonStock",
    (data?.commonStock || []).filter((id) => stockable(records.get(id) || {})),
  );
  for (const group of data?.collections || []) {
    sets.set(group.id, new Set());
    add(group.id, group.partIds);
  }
  return { records, sets, roots };
}
function iconLink(title, href, icon) {
  const link = node("a", "", "parts-shortcut");
  link.href = href;
  link.append(itemIcon(icon), node("span", title));
  return link;
}
function heading(text) {
  return node("h2", text, "parts-nav-title");
}
const action = (text, run) => button(text, run, { small: true });

export function createPartsViews({ repaint, select, href, reload, confirm }) {
  const rail = byId("parts-rail"),
    head = byId("parts-context"),
    toggle = byId("parts-browse"),
    editor = byId("parts-organize"),
    warning = byId("parts-warning");
  const phone = matchMedia("(max-width: 62.5rem)");
  let data,
    index,
    view = "all",
    inventory = false,
    saving = false,
    token = 0;
  function reveal(open) {
    rail.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "Hide views" : "Browse parts";
  }
  reveal(!phone.matches);
  phone.addEventListener("change", () => reveal(!phone.matches));
  toggle.onclick = () => reveal(rail.hidden);

  function close() {
    token++;
    editor.hidden = true;
    editor.replaceChildren();
  }
  function choose(id) {
    close();
    view = id;
    if (phone.matches) reveal(false);
    select(id);
    paint();
  }
  function problem(message) {
    warning.replaceChildren();
    if (message)
      warning.append(node("span", message), action("Reload parts", reload));
  }
  async function save(next, notice, goTo) {
    if (saving) return;
    saving = true;
    const target = editor.hidden
      ? warning
      : editor.querySelector('[role="alert"]');
    target.replaceChildren();
    byId("parts-directory").inert = true;
    try {
      const updated = await saveOrganization(next);
      refresh({ ...last, data: updated });
      if (goTo) choose(goTo);
      else repaint();
      confirm(notice);
    } catch (e) {
      target.append(
        node("span", e.message || "Could not save changes."),
        action("Reload parts", reload),
      );
      target.scrollIntoView({ block: "nearest" });
    } finally {
      saving = false;
      byId("parts-directory").inert = false;
    }
  }
  // Editors load only when needed. A late import cannot reopen a form after
  // the user switched lists or the account data refreshed.
  async function open(kind, props = {}) {
    const request = ++token;
    try {
      const module = await import("./parts-organize.js");
      if (request !== token || !data) return;

      module.organizationPanel({
        kind,
        editor,
        close,
        open,
        data,
        index,
        save,
        href,
        inventory,
        stockable,
        ...props,
      });
      if (phone.matches) reveal(false);
      editor.hidden = false;
      editor.scrollIntoView({ block: "nearest" });
      editor
        .querySelector("input,select,button")
        ?.focus({ preventScroll: true });
    } catch (e) {
      problem(e.message);
    }
  }
  function organize(items) {
    if (data && items.length) void open("organize", { items });
  }
  function pin(item) {
    const id = organizationKey(item);
    if (!data || !id) return null;
    const on = index.sets.get("pinned").has(id);
    const star = node("button", "", "part-star");
    star.type = "button";
    star.setAttribute("aria-label", (on ? "Unpin " : "Pin ") + titleOf(item));
    star.setAttribute("aria-pressed", String(on));
    star.append(itemIcon("star"));
    star.onclick = () => {
      const pinned = on
        ? data.pinned.filter((k) => k !== id)
        : [...data.pinned, id];
      void save(
        { ...data, pinned },
        titleOf(item) + (on ? " unpinned." : " pinned."),
      );
    };
    return star;
  }
  function choice(id, title, icon) {
    const control = node("button", "", "parts-shortcut");
    control.type = "button";
    control.setAttribute("aria-label", title);
    if (view === id) control.setAttribute("aria-current", "page");
    control.append(
      itemIcon(icon),
      node("span", title),
      node("small", String(index.sets.get(id).size)),
    );
    control.onclick = () => choose(id);
    return control;
  }
  function paint() {
    const group = data?.collections.find((g) => g.id === view);
    const shown = views.filter(
      ([id]) =>
        (data || !["pinned", "commonStock"].includes(id)) &&
        (inventory || id !== "commonStock"),
    );
    const title =
      group?.name || shown.find(([id]) => id === view)?.[1] || "All parts";
    const expanded = rail.querySelector("details")?.open;
    rail.replaceChildren(
      ...shown.map(([id, name, icon]) => choice(id, name, icon)),
    );
    rail.append(iconLink("Categories & families", "/workshop.html", "book"));
    if (data) {
      rail.append(heading("Collections"));
      for (const c of data.collections)
        rail.append(choice(c.id, c.name, "folder"));
      const create = action("New collection", () => open("new"));
      create.prepend(itemIcon("add"));
      rail.append(create);
    }
    if (last.partsOnly) {
      rail.append(
        iconLink("Original records", "/project.html?view=originals", "folder"),
      );
    } else {
      rail.append(
        heading("Assembly workspaces"),
        iconLink("Open workspaces", "/project.html", "assembly"),
        iconLink("Move to Parts", "/project.html?view=move-parts", "part"),
      );
    }
    if (index.roots.length) {
      const links = node("details");
      links.open = expanded ?? index.roots.length <= 5;
      links.append(
        node("summary", "Browse workspaces · " + index.roots.length),
      );
      for (const p of index.roots)
        links.append(iconLink(titleOf(p), assemblyHref(p.id), "folder"));
      rail.append(links);
    }
    rail.append(iconLink("Parts guide", "/knowledge.html?view=parts", "book"));
    head.replaceChildren();
    const summary = node("div", "", "parts-heading-row");
    summary.append(node("h2", title));
    if (group)
      summary.append(
        button("Add parts", () => open("members", { group }), {
          small: true,
          variant: "primary",
        }),
        action("Compare with BOM", () => open("compare", { group })),
        action("Edit collection", () => open("edit", { group })),
      );
    if (data && view === "commonStock")
      summary.append(action("Choose parts", () => open("members")));
    if (view !== "all") head.append(summary);
    if (group)
      head.append(
        node(
          "p",
          group.description ||
            "Membership leaves quantities and inventory unchanged.",
          "muted",
        ),
      );
    if (view === "commonStock")
      head.append(
        node(
          "p",
          "Use Inventory on each part to configure reorder points and quantities. Marking common stock alone places no orders.",
          "muted",
        ),
      );
  }
  let last;
  function refresh(options) {
    close();
    last = options;
    data = options.data;
    inventory = options.inventory;
    index = indexedParts(options.items, options.projects, data);
    const params = new URLSearchParams(location.search);
    const next = params.get("category");
    view =
      next &&
      index.sets.has(next) &&
      !params.has("item") &&
      !params.has("partId") &&
      (inventory || next !== "commonStock")
        ? next
        : "all";
    paint();
    problem(
      options.problem
        ? "Collections could not load. " + options.problem.message
        : "",
    );
  }
  function visible(items, selected, filters) {
    if (!index) return items;
    const roots = byId("parts-workspaces");
    roots.replaceChildren();
    if (selected || view === "all") return items;
    const keys = index.sets.get(view);
    const query = filters.search.trim().toLowerCase();
    if (
      ![
        "type",
        "projectId",
        "owner",
        "mfg",
        "rev",
        "stock",
        "scope",
        "filter",
      ].some((k) => filters[k])
    ) {
      for (const p of index.roots) {
        if (
          !keys.has(organizationKey(p)) ||
          !titleOf(p).toLowerCase().includes(query)
        )
          continue;
        const row = node("div", "", "parts-heading-row");
        row.append(iconLink(titleOf(p), assemblyHref(p.id), "assembly"));
        if (data)
          row.append(
            pin(p),
            action("Organize", () => organize([p])),
          );
        roots.append(row);
      }
    }
    return items.filter((item) => keys.has(organizationKey(item)));
  }
  return {
    refresh,
    visible,
    organize,
    pin,
    close,
    available: (item) => !!data && !!organizationKey(item),
    common: (item) =>
      inventory && index?.sets.get("commonStock").has(organizationKey(item)),
    get rootCount() {
      return byId("parts-workspaces").childElementCount;
    },
    get ready() {
      return !!data;
    },
  };
}
