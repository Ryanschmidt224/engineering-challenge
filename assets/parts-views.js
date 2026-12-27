import { listProfile, savePersonalLists } from "./personal-lists.js";
import { organizationKey, saveOrganization } from "./part-organization.js";
import { projectLabel } from "./project-identity.js";
import { asAssembly } from "./item-directory.js";
import { itemIcon } from "./item-icon.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

// Collection IDs cannot contain a colon. A collection called "mine" can
// therefore coexist with the personal view, including in a bookmarked URL.
const mine = ":mine";
const views = [
  ["all", "All parts", "part"],
  [mine, "My parts", "person"],
  ["assemblies", "Assemblies", "assembly"],
  ["individual", "Individual parts", "part"],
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
export function indexedParts(items, projects, data, personal) {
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

  add(mine, personal?.parts || []);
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
  const byGroup = new Map(groups.map((group) => [group.id, group]));
  const myGroups = (personal?.collections || [])
    .map((id) => byGroup.get(id))
    .filter(Boolean);
  return { records, sets, roots, memberships, groups, myGroups };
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
    mineFilter = "";
  // Build the search text only for groups that someone actually filters.
  // Cache by collection ID until a new part directory replaces the index.
  const searchText = new Map();
  function matches(group, query) {
    const text = query.trim().toLocaleLowerCase();
    if (!text) return true;
    if (!searchText.has(group.id)) {
      const members = [];
      for (const id of index.sets.get(group.id) || []) {
        const p = index.records.get(id);
        if (p) members.push(titleOf(p));
      }
      searchText.set(
        group.id,
        [
          group.name,
          group.description,
          owners && collectionOwnerName(owners, group.ownerId),
          ...members,
        ]
          .join(" ")
          .toLocaleLowerCase(),
      );
    }
    return text
      .split(/\s+/)
      .every((word) => searchText.get(group.id).includes(word));
  }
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
  function saveProfile(next, notice) {
    return save(next, notice, null, true);
  }
  async function save(next, notice, goTo, profile = false) {
    if (saving) return;
    saving = true;
    const target = editor.hidden
      ? warning
      : editor.querySelector('[role="alert"]');
    target.replaceChildren();
    byId("parts-directory").inert = true;
    try {
      // Shared owner changes and personal shortcuts have independent
      // revisions. Send each edit only to the list it actually changes.
      const updated = profile
        ? await savePersonalLists(next)
        : await saveOrganization(next);
      if (profile || goTo) mineFilter = "";
      // A newly created or renamed collection must be findable immediately,
      // even when the old filter wouldn't match its name or owner.
      if (goTo && goTo !== "all") {
        ownerFilter = "";
        collectionFilter = "";
        byId("parts-all-collections").open = true;
      }
      refresh({
        ...last,
        ...(profile ? { personal: updated } : { data: updated }),
      });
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
      const manager = kind === "manage";
      const render = manager
        ? (await import("./manage-collections.js")).renderCollectionManager
        : (await import("./parts-organize.js")).organizationPanel;
      if (request !== token || !data) return;

      editor.replaceChildren();
      render({
        matches,
        saveProfile,
        personal: last.personal,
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
      head.hidden = manager || kind === "edit" || kind === "delete";
      editor.hidden = false;
      editor.scrollIntoView({ block: "nearest" });
      editor
        .querySelector("input,select,button")
        ?.focus({ preventScroll: true });
    } catch (e) {
      problem(e.message);
    }
  }
  function organize(items, kind = "organize", isCurrent) {
    if (data && items.length) void open(kind, { items, isCurrent });
  }
  function collectionSection(id, title, expanded) {
    const panel = node("details", "", "collection-section");
    panel.id = id;
    panel.open = expanded;
    panel.append(node("summary", title));
    rail.append(panel);
    return panel;
  }
  function collections(myOpen, allOpen) {
    const my = collectionSection(
      "parts-my-collections",
      "My collections",
      myOpen,
    );
    if (index.myGroups.length) {
      const search = node("input", "", "ui-control");
      search.type = "search";
      search.placeholder = "Filter my collections";
      search.setAttribute("aria-label", search.placeholder);
      search.value = mineFilter;
      const list = node("div", "", "collection-list");
      function showMine() {
        mineFilter = search.value;
        list.replaceChildren();
        for (const c of index.myGroups)
          if (matches(c, mineFilter))
            list.append(choice(c.id, c.name, "folder"));
        if (!list.childElementCount)
          list.append(node("p", "No matching collections.", "muted"));
      }
      search.oninput = showMine;
      showMine();
      my.append(search, list);
    }
    if (!index.myGroups.length)
      my.append(
        node(
          "p",
          last.personalProblem
            ? "My collections unavailable."
            : "Choose collections in My settings.",
          "muted",
        ),
      );
    const all = collectionSection(
      "parts-all-collections",
      "Collections",
      allOpen,
    );
    // Most visits need only the personal list. Defer building the larger
    // directory and owner filter until the user expands it.
    const show = () => {
      if (!all.open) return;
      all.ontoggle = null;
      allCollections(all);
    };
    all.ontoggle = show;
    show();
  }
  function allCollections(all) {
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
    // Filtering only changes shortcuts. Never select another collection
    // or disturb the part search as the user types in this box.
    function list() {
      results.replaceChildren();
      for (const c of index.groups) {
        const id = !c.ownerId
          ? ":none"
          : owners?.has(c.ownerId)
            ? c.ownerId
            : ":missing";
        if (
          (ownerFilter && ownerFilter !== id) ||
          !matches(c, collectionFilter)
        )
          continue;
        results.append(choice(c.id, c.name, "folder"));
      }
      if (!results.childElementCount)
        results.append(
          node(
            "p",
            ownerFilter || collectionFilter
              ? "No matching collections."
              : "No collections yet.",
            "muted",
          ),
        );
    }
    owner.onchange = () => {
      ownerFilter = owner.value;
      list();
    };
    filter.oninput = () => {
      collectionFilter = filter.value;
      list();
    };
    list();
    all.append(filter);
    if (owners) all.append(owner);
    all.append(results);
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
        (data || id !== "commonStock") && (inventory || id !== "commonStock"),
    );
    const title =
      group?.name || shown.find(([id]) => id === view)?.[1] || "All parts";
    const expanded = byId("parts-workspace-list")?.open;
    const myOpen = byId("parts-my-collections")?.open ?? true;
    const allOpen =
      byId("parts-all-collections")?.open ??
      (!!group && !index.myGroups.includes(group));
    rail.replaceChildren(
      ...shown.map(([id, name, icon]) => choice(id, name, icon)),
    );
    if (last.personal) rail.prepend(listProfile(last.personal).label);
    rail.append(iconLink("Categories & families", "/workshop.html", "book"));
    if (data) {
      collections(myOpen, allOpen);
      const create = action("New collection", () => open("new"));
      create.prepend(itemIcon("add"));
      rail.append(
        action("Manage collections", () => open("manage")),
        create,
      );
    }
    rail.append(
      iconLink("My settings", "/items.html?view=my-settings", "settings"),
    );
    if (!last.partsOnly) {
      rail.append(
        heading("Assembly workspaces"),
        iconLink("Open workspaces", "/project.html", "assembly"),
        iconLink("Move to Parts", "/project.html?view=move-parts", "part"),
      );
    }
    if (index.roots.length) {
      const links = node("details");
      links.id = "parts-workspace-list";
      links.open = expanded ?? index.roots.length <= 5;
      links.append(
        node("summary", "Browse workspaces · " + index.roots.length),
      );
      for (const p of index.roots)
        links.append(iconLink(titleOf(p), assemblyHref(p.id), "folder"));
      rail.append(links);
    }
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
    searchText.clear();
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
    index = indexedParts(
      options.items,
      options.projects,
      data,
      options.personal,
    );
    const collection = byId("items-collection");
    const prior = collection.value;
    // The special values contain a colon, which cannot occur in a
    // collection ID. A real collection named “None” remains addressable.
    collection.replaceChildren(
      new Option(data ? "All collections" : "Collections unavailable", ""),
    );
    if (data) {
      collection.add(new Option("No collection", ":none"));
      collection.add(new Option("Any collection", ":any"));
      collection.add(new Option("Multiple collections", ":multiple"));
      if (options.personal)
        collection.add(new Option("In my collections", ":personal"));
      for (const group of index.groups)
        collection.add(new Option(group.name, group.id));
    }
    collection.value = prior;
    if (collection.selectedIndex < 0) collection.value = "";
    const params = new URLSearchParams(location.search);
    const category = params.get("category");
    const next =
      ["pinned", "mine"].includes(category) && !index.sets.has(category)
        ? mine
        : category;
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
        : options.personalProblem
          ? "My parts and My collections could not load. " +
            options.personalProblem.message
          : "",
    );
  }
  function visible(items, selected, filters) {
    if (!index) return items;
    const roots = byId("parts-workspaces");
    roots.replaceChildren();
    if (selected) return items;
    // Set insertion order is the saved sequence. Filtering can remove rows
    // from this list but must never replace that sequence with catalog order.
    if (view === mine)
      items = Array.from(index.sets.get(mine), (key) =>
        index.records.get(key),
      ).filter((item) => !item.workspaceId);
    const filter = filters.collection;
    if (data && filter) {
      const members =
        filter === ":personal"
          ? (index.profileMembers ??= new Set(
              index.myGroups.flatMap((group) => group.partIds),
            ))
          : index.sets.get(filter);
      items = items.filter((item) => {
        const key = organizationKey(item);
        if (filter === ":none") return !index.memberships.has(key);
        if (filter === ":any") return index.memberships.has(key);
        if (filter === ":multiple")
          return index.memberships.get(key)?.length > 1;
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
        if (data) row.append(action("Organize", () => organize([p])));
        roots.append(row);
      }
    }
    return items.filter((item) => keys.has(organizationKey(item)));
  }
  return {
    refresh,
    visible,
    organize,
    close,
    available: (item) => !!data && !!organizationKey(item),
    memberships: (item) =>
      data
        ? index.memberships.get(organizationKey(item))?.join(", ") || ""
        : null,
    common: (item) =>
      inventory && index?.sets.get("commonStock").has(organizationKey(item)),
    get personalOrder() {
      return view === mine;
    },
    get emptyListMessage() {
      if (view !== mine) return "";
      if (last.personalProblem) return "My parts unavailable.";
      return index.sets.get(mine).size ? "" : "Choose parts in My settings.";
    },
    get rootCount() {
      return byId("parts-workspaces").childElementCount;
    },
    get hasCollections() {
      return !!data?.collections.length;
    },
    get ready() {
      return !!data;
    },
  };
}
