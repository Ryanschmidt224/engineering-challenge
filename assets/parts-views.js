import { savePersonalLists } from "./personal-lists.js";
import { organizationKey, saveOrganization } from "./part-organization.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import {
  assemblyHref,
  collectionOwnerName,
  collectionOwners,
  createPartsNavigation,
  iconLink,
  indexedParts,
  mine,
  stockable,
  titleOf,
} from "./parts-navigation.js";
export {
  assemblyHref,
  collectionOwnerName,
  indexedParts,
  titleOf,
} from "./parts-navigation.js";

const byId = (id) => document.getElementById(id);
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
  let owners;
  const {
    paint: paintNavigation,
    matches,
    resetFilters,
  } = createPartsNavigation({ rail, choose, open });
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
      // A newly created or renamed collection must be findable immediately,
      // even when the old filter wouldn't match its name or owner.
      if (profile || goTo) resetFilters(goTo);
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
  function paint() {
    const { group, title } = paintNavigation(last, index, owners, view);
    head.replaceChildren();
    const summary = node("div", "", "parts-heading-row");
    summary.append(node("h2", title));
    if (group && last.readOnly) summary.append(action("Compare with BOM",()=>open("compare",{group})));
    if (group && !last.readOnly)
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
    if (!last.readOnly && data && view === "commonStock")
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
    owners = collectionOwners(options);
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
    open,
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
