import { organizationKey, saveOrganization } from "./part-organization.js";
import { projectLabel } from "./project-identity.js";
import { asAssembly } from "./item-directory.js";
import { itemIcon } from "./item-icon.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

const views = [
  ["all", "All parts", "part"],
  ["assemblies", "Assemblies", "assembly"],
  ["individual", "Individual parts", "part"],
  ["pinned", "Pinned", "pin"],
  ["commonStock", "Common parts", "inventory"],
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
  // Index the reverse relationship once per saved organization. A part in
  // three collections remains one selectable row with three visible names.
  const memberships = new Map();
  const groups = [...(data?.collections || [])].sort((a, b) =>
    a.name.localeCompare(b.name, "en", { numeric: true }),
  );
  for (const group of groups) {
    sets.set(group.id, new Set());
    add(group.id, group.partIds);
    for (const key of sets.get(group.id)) {
      if (!memberships.has(key)) memberships.set(key, []);
      memberships.get(key).push(group.name);
    }
  }
  return { records, sets, roots, memberships, groups };
}
// Persist only People IDs. A renamed person automatically gets their
// current label, while an unresolved ID stays distinct from Unassigned.
export function collectionOwnerName(owners, id) {
  if (!id) return "Unassigned";
  const person = owners?.get(id);
  return person
    ? person.name + (person.archived ? " (archived)" : "")
    : "Unavailable owner";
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
  let owners,
    ownerFilter = "",
    collectionFilter = "",
    pinnedOnly = false;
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
    head.hidden = false;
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
      // A newly created or renamed collection must be findable immediately,
      // even when the old filter wouldn't match its name or pin.
      if (goTo && goTo !== "all") {
        ownerFilter = "";
        collectionFilter = "";
        pinnedOnly = false;
      }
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
        owners,
        team: last.team,
        href,
        inventory,
        stockable,
        ...props,
      });
      if (phone.matches) reveal(false);
      head.hidden = kind === "edit" || kind === "delete";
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
  function pinControl(title, on, change) {
    const control = node("button", "", "part-pin");
    control.type = "button";
    control.setAttribute("aria-label", (on ? "Unpin " : "Pin ") + title);
    control.setAttribute("aria-pressed", String(on));
    control.append(itemIcon("pin"));
    control.onclick = () => {
      // Organization is saved in one versioned record. Don't replace an
      // open editor's draft by saving a pin from an earlier copy.
      if (!editor.hidden) {
        const alert = editor.querySelector('[role="alert"]');
        alert.textContent =
          "Save or cancel the current edit before changing pins.";
        alert.scrollIntoView({ block: "nearest" });
        return;
      }
      change();
    };
    return control;
  }
  function pin(item) {
    const id = organizationKey(item);
    if (!data || !id) return null;
    const on = index.sets.get("pinned").has(id);
    return pinControl(titleOf(item), on, () => {
      const pinned = on
        ? data.pinned.filter((k) => k !== id)
        : [...data.pinned, id];
      void save(
        { ...data, pinned },
        titleOf(item) + (on ? " unpinned." : " pinned."),
      );
    });
  }
  function collections() {
    const filter = node("input", "", "ui-control");
    filter.type = "search";
    filter.placeholder = "Filter collections";
    filter.setAttribute("aria-label", filter.placeholder);
    filter.value = collectionFilter;
    const owner = node("select", "", "ui-control");
    owner.setAttribute("aria-label", "Filter collections by owner");
    owner.add(new Option("All owners", ""));
    owner.add(new Option("Unassigned", ":none"));
    if (owners) {
      const assigned = new Set(
        data.collections.map((c) => c.ownerId).filter(Boolean),
      );
      for (const person of owners.values())
        if (!person.archived || assigned.has(person.id))
          owner.add(
            new Option(collectionOwnerName(owners, person.id), person.id),
          );
      if ([...assigned].some((id) => !owners.has(id)))
        owner.add(new Option("Unavailable owner", ":missing"));
    }
    owner.value = ownerFilter;
    if (owner.selectedIndex < 0) ownerFilter = owner.value = "";
    const results = node("div", "", "collection-list");
    const pinned = node("button", "", "parts-shortcut");
    pinned.type = "button";
    pinned.setAttribute("aria-label", "Pinned collections");
    pinned.append(
      itemIcon("pin"),
      node("span", "Pinned"),
      node("small", String(data.collections.filter((c) => c.pinned).length)),
    );
    // Filtering only changes shortcuts. Never select another collection
    // or disturb the part search as the user types in this box.
    function list() {
      pinned.setAttribute("aria-pressed", String(pinnedOnly));
      const words = collectionFilter.trim().toLowerCase().split(/\s+/);
      results.replaceChildren();
      for (const c of data.collections) {
        const id = !c.ownerId
          ? ":none"
          : owners?.has(c.ownerId)
            ? c.ownerId
            : ":missing";
        if (
          (ownerFilter && ownerFilter !== id) ||
          (pinnedOnly && !c.pinned) ||
          !words.every((w) => c.name.toLowerCase().includes(w))
        )
          continue;
        const row = node("div", "", "collection-shortcut");
        row.append(
          choice(c.id, c.name, "folder"),
          pinControl("collection " + c.name, !!c.pinned, () => {
            const next = data.collections.map((g) =>
              g.id === c.id ? { ...g, pinned: !c.pinned } : g,
            );
            void save(
              { ...data, collections: next },
              c.name + (c.pinned ? " unpinned." : " pinned."),
            );
          }),
        );
        results.append(row);
      }
      if (
        !results.childElementCount &&
        (ownerFilter || pinnedOnly || collectionFilter)
      )
        results.append(
          node(
            "p",
            pinnedOnly && !collectionFilter && !ownerFilter
              ? "No pinned collections."
              : "No matching collections.",
            "muted",
          ),
        );
    }
    pinned.onclick = () => {
      pinnedOnly = !pinnedOnly;
      list();
    };
    owner.onchange = () => {
      ownerFilter = owner.value;
      list();
    };
    filter.oninput = () => {
      collectionFilter = filter.value;
      list();
    };
    list();
    rail.append(heading("Collections"), pinned, filter);
    if (owners) rail.append(owner);
    rail.append(results);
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
      collections();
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
        button("Delete collection", () => open("delete", { group }), {
          small: true,
          variant: "danger",
        }),
      );
    if (data && view === "commonStock")
      summary.append(action("Choose parts", () => open("members")));
    if (view !== "all") head.append(summary);
    if (group && last.team)
      head.append(
        node("p", "Owner · " + collectionOwnerName(owners, group.ownerId)),
      );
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
          "Use Inventory on each part to configure reorder points and quantities. Adding to Common parts alone places no orders.",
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
    owners =
      options.team && options.people
        ? new Map(
            [...options.people]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => [p.id, p]),
          )
        : null;
    if (!owners) ownerFilter = "";
    index = indexedParts(options.items, options.projects, data);
    const collection = byId("items-collection");
    const prior = collection.value;
    // The two special values contain a colon, which cannot occur in a
    // collection ID. A real collection named “None” remains addressable.
    collection.replaceChildren(
      new Option(data ? "All collections" : "Collections unavailable", ""),
    );
    if (data) {
      collection.add(new Option("No collection", ":none"));
      collection.add(new Option("Any collection", ":any"));
      for (const group of index.groups)
        collection.add(new Option(group.name, group.id));
    }
    collection.value = prior;
    if (collection.selectedIndex < 0) collection.value = "";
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
    if (selected) return items;
    const filter = filters.collection;
    if (data && filter) {
      const members = index.sets.get(filter);
      items = items.filter((item) => {
        const key = organizationKey(item);
        if (filter === ":none") return !index.memberships.has(key);
        if (filter === ":any") return index.memberships.has(key);
        return members?.has(key);
      });
    }
    if (view === "all") return items;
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
        "collection",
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
    memberships: (item) =>
      data
        ? index.memberships.get(organizationKey(item))?.join(", ") || ""
        : null,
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
