import { renderPartsTabs } from "./parts-tabs.js";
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
    heading = document.querySelector(".items-heading"),
    editor = byId("parts-organize"),
    warning = byId("parts-warning");
  let scope,
    lastScope,
    lastCollection,
    lastList = "all";
  let data,
    index,
    view = "all",
    inventory = false,
    saving = false,
    token = 0;
  let owners;
  const { prepare, myCollections, allCollections, matches, resetFilters } =
    createPartsNavigation({ rail, choose, open });
  function close() {
    token++;
    editor.hidden = true;
    head.hidden = false;
    editor.replaceChildren();
  }
  function choose(id, nextScope) {
    close();
    const group = index.groups.find((g) => g.id === id);
    if (group) {
      lastCollection = id;
      nextScope =
        nextScope ||
        (scope === "my" && index.myGroups.includes(group) ? "my" : "all");
    }
    if (nextScope) lastScope = nextScope;
    else lastList = id;
    scope = nextScope;
    view = id;
    select(id, scope);
    paint();
  }
  function switchScope(next) {
    const groups = next === "my" ? index.myGroups : index.groups;
    const selected = groups.find((g) => g.id === lastCollection) || groups[0];
    choose(selected?.id || "all", next);
  }
  function switchGroup(collections) {
    if (collections === !!scope) return;
    if (collections)
      switchScope(lastScope || (index.myGroups.length ? "my" : "all"));
    else choose(index.sets.has(lastList) ? lastList : "all");
  }
  function workspaces() {
    if (last.partsOnly && !index.roots.length) return;
    const links = node("details", "", "parts-spaces");
    const area = node("div", "", "parts-popup");
    links.append(node("summary", "Assembly workspaces"), area);
    if (!last.partsOnly)
      area.append(
        iconLink("Open workspaces", "/project.html", "assembly"),
        iconLink("Move to Parts", "/project.html?view=move-parts", "part"),
      );
    for (const p of index.roots)
      area.append(iconLink(titleOf(p), assemblyHref(p.id), "folder"));
    return links;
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
    const { group, title } = prepare(last, index, owners, view);
    const focused = rail.contains(document.activeElement)
      ? document.activeElement.getAttribute("aria-label")
      : null;
    renderPartsTabs(rail, {
      active: scope ? "collections" : view,
      choose,
      index,
      scope,
      switchScope,
      open,
      inventory: inventory && !!data,
      personal: last.personal,
      readOnly: last.readOnly,
      developmentCount: last.developmentCount,
      workspaces: workspaces(),
      heading,
      showLists: () => switchGroup(false),
      showCollections: data ? () => switchGroup(true) : null,
    });
    // Keep the full directory and owner filter inside the switcher. The
    // selected collection, not the search results, owns the table below.
    const chooser = node(
      "button",
      group?.name || "Choose a collection",
      "ui-button collection-title",
    );
    if (scope) {
      const choices = node("div", "", "parts-collection-picker");
      choices.id =
        scope === "my" ? "parts-my-collections" : "parts-all-collections";
      choices.popover = "auto";
      if (scope === "my") myCollections(choices);
      else allCollections(choices);
      rail.append(choices);
      chooser.type = "button";
      chooser.setAttribute(
        "aria-label",
        "Switch collection, " + chooser.textContent,
      );
      chooser.popoverTargetElement = choices;
      choices.onbeforetoggle = (e) => {
        if (e.newState !== "open") return;
        const rect = chooser.getBoundingClientRect();
        choices.style.left =
          Math.max(8, Math.min(rect.left, innerWidth - 432)) + "px";
        // Keep the tabs accessible above the picker after the page has
        // scrolled to a saved collection. Small screens can scroll the list.
        const below = innerHeight - rect.bottom - 12;
        choices.style.top =
          below < 145 ? "auto" : Math.max(8, rect.bottom + 4) + "px";
        choices.style.bottom =
          below < 145 ? Math.max(8, innerHeight - rect.top + 4) + "px" : "auto";
        choices.style.maxHeight =
          Math.max(
            120,
            Math.min(innerHeight * 0.48, below < 145 ? rect.top - 12 : below),
          ) + "px";
      };
      choices.ontoggle = () => {
        if (choices.matches(":popover-open"))
          choices.querySelector("input")?.focus({ preventScroll: true });
      };
    }
    if (focused)
      rail
        .querySelector('[aria-label="' + CSS.escape(focused) + '"]')
        ?.focus({ preventScroll: true });
    // An empty collection scope must never make the entire parts catalog
    // look like the selection about to be edited.
    byId("parts-results").querySelector(".items-panel").hidden =
      !!scope && !group;

    head.replaceChildren();
    const summary = node("div", "", "parts-heading-row");
    if (scope) {
      const label = node("h2");
      label.append(chooser);
      summary.append(label);
      if (group && last.personal && !last.personalProblem) {
        const personal = last.personal;
        const mine = personal.collections.includes(group.id);
        const toggle = action(
          mine ? "Remove from My collections" : "Add to My collections",
          () =>
            saveProfile(
              {
                ...personal,
                collections: mine
                  ? personal.collections.filter((k) => k !== group.id)
                  : [...personal.collections, group.id],
              },
              mine
                ? "Removed from My collections."
                : "Added to My collections.",
            ),
        );
        toggle.setAttribute("aria-pressed", String(mine));
        summary.append(toggle);
      }
    } else summary.append(node("h2", title));
    if (group && last.readOnly)
      summary.append(
        action("Compare with BOM", () => open("compare", { group })),
      );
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
    if (scope || view === "commonStock") head.append(summary);
    if (group) {
      const count = index.sets.get(group.id).size;
      head.append(
        node(
          "p",
          [
            count + (count === 1 ? " item" : " items"),
            last.team &&
              "Owner · " + collectionOwnerName(owners, group.ownerId),
            group.description,
          ]
            .filter(Boolean)
            .join("  ·  "),
          "muted",
        ),
      );
    } else if (scope)
      head.append(
        node(
          "p",
          scope === "my"
            ? "No collections selected. Browse All collections to add one."
            : "No collections yet.",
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
    // Count drafts in All parts without making them collection/stock targets.
    for (const draft of options.drafts || [])
      index.sets.get("all").add(organizationKey(draft));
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
    const group = index.groups.find((g) => g.id === view);
    const browsing =
      data &&
      (params.get("view") === "collections" ||
        ["manage", "new"].includes(params.get("collections")));
    if (group || browsing) {
      const list = params.get("collectionList") || scope;
      // A shared bookmark must open the requested collection even when
      // the current profile doesn't have it in My collections.
      if (group)
        scope = index.myGroups.includes(group) && list !== "all" ? "my" : "all";
      else if (list === "my" || list === "all") scope = list;
      else scope = index.myGroups.length ? "my" : "all";
      const options = scope === "my" ? index.myGroups : index.groups;
      view = group?.id || options[0]?.id || "all";
      lastCollection = view;
      lastScope = scope;
    } else {
      scope = undefined;
      lastList = view;
    }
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
    if (view === "all")
      return !scope && !filter && last.drafts?.length
        ? items.concat(last.drafts)
        : items;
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
