import { listProfile } from "./personal-lists.js";
import {
  organizationKey,
  projectLabel,
  asAssembly,
} from "./project-identity.js";
import { itemIcon } from "./item-icon.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

// Collection IDs cannot contain a colon. A collection called "mine" can
// therefore coexist with the personal view, including in a bookmarked URL.
export const mine = ":mine";
export const partLists = [
  ["all", "All parts", "part"],
  [mine, "My parts", "person"],
  ["assemblies", "Assemblies", "assembly"],
  ["individual", "Components", "part"],
  ["commonStock", "Common parts", "inventory"],
  ["tools", "Tools & equipment", "tool"],
];
const byId = (id) => document.getElementById(id);
export const stockable = (item) =>
  !item.workspaceId &&
  !item.development &&
  item.kind === "part" &&
  !item.archived;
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
  const sets = new Map(partLists.map(([id]) => [id, new Set()]));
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
export function iconLink(title, href, icon) {
  const link = node("a", "", "parts-shortcut");
  link.href = href;
  link.append(itemIcon(icon), node("span", title));
  return link;
}
function heading(text) {
  return node("h2", text, "parts-nav-title");
}
const action = (text, run) => button(text, run, { small: true });

export function collectionOwners(options) {
  return options.team && options.people
    ? new Map(
        [...options.people]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((p) => [p.id, p]),
      )
    : null;
}

// Both Parts and an open part render the same shortcuts. Callers choose
// whether a shortcut filters the current table or navigates back to it.
export function createPartsNavigation({ rail, choose, open, onProfile }) {
  let last, index, data, inventory, view;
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
          group.number,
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
    myCollections(my);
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
  function myCollections(my) {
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
  function prepare(options, currentIndex, choices, selected) {
    if (currentIndex !== index) searchText.clear();
    last = options;
    data = options.data;
    inventory = options.inventory;
    index = currentIndex;
    owners = choices;
    view = selected;
    if (!owners) ownerFilter = "";
    const group = data?.collections.find((g) => g.id === view);
    const shown = partLists.filter(
      ([id]) =>
        (id !== "tools" || view === "tools") &&
        (data || id !== "commonStock") &&
        (inventory || id !== "commonStock"),
    );
    const title =
      group?.name || shown.find(([id]) => id === view)?.[1] || "All parts";
    return { group, title, shown };
  }
  function paint(options, currentIndex, choices, selected) {
    const { group, title, shown } = prepare(
      options,
      currentIndex,
      choices,
      selected,
    );
    const expanded = byId("parts-workspace-list")?.open;
    const myOpen = byId("parts-my-collections")?.open ?? true;
    const allOpen =
      byId("parts-all-collections")?.open ??
      (!!group && !index.myGroups.includes(group));
    rail.replaceChildren(
      ...shown.map(([id, name, icon]) => choice(id, name, icon)),
    );
    if (last.personal)
      rail.prepend(listProfile(last.personal, onProfile).label);
    rail.append(iconLink("Warehouse", "/workshop.html?from=parts", "book"));
    if (data) {
      collections(myOpen, allOpen);
      if (!last.readOnly) {
        const create = action("New collection", () => open("new"));
        create.prepend(itemIcon("add"));
        rail.append(
          action("Manage collections", () => open("manage")),
          create,
        );
      }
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
    return { group, title };
  }
  function resetFilters(goTo) {
    mineFilter = "";
    if (!goTo || goTo === "all") return;
    ownerFilter = "";
    collectionFilter = "";
    const section = byId("parts-all-collections");
    if (section?.tagName === "DETAILS") section.open = true;
  }
  return {
    paint,
    prepare,
    myCollections,
    allCollections,
    matches,
    resetFilters,
  };
}
