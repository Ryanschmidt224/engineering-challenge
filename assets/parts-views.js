import { readPreference, savePreference } from "./browser-preferences.js";
import { itemIcon } from "./item-icon.js";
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
  const hideDrafts = byId("items-hide-development");
  let draftKey, draftsHidden;
  hideDrafts.onchange = () => {
    if (draftKey) savePreference(draftKey, hideDrafts.checked);
    repaint({ keepSelection: true });
  };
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
  const { prepare, matches, resetFilters } = createPartsNavigation({
    rail,
    choose,
    open,
  });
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
    const groups = index.myGroups.length ? index.myGroups : index.groups;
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
      // A direct Collections link may have no category. Reordering the pins
      // must not change the table underneath the active collection.
      refresh(
        { ...last, ...(profile ? { personal: updated } : { data: updated }) },
        profile && scope ? view : null,
      );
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
      if (kind === "new") {
        const { openCollection } = await import("./collection-entry.js");
        if (request === token && data) await openCollection();
        return;
      }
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
    hideDrafts.parentElement.hidden = !!scope || view !== "all";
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
      group
        ? [group.number, group.name].filter(Boolean).join(" · ")
        : "Choose a collection",
      "ui-button collection-title",
    );
    if (scope) {
      const create = action("New collection", () => open("new"));
      create.prepend(itemIcon("add"));
      const manage = action("Manage collections", () => open("manage"));
      manage.prepend(itemIcon("folder"));
      // A change of view can replace the trigger while its module loads.
      chooser.disabled = true;
      void import("./collection-picker.js")
        .then(({ collectionPicker }) => {
          if (!chooser.isConnected) return;
          chooser.disabled = false;
          collectionPicker({
            host: rail,
            trigger: chooser,
            group: group?.id,
            all: index.groups,
            personal: last.personal,
            account: data.account,
            matches,
            owners,
            choose: (id) => choose(id, "all"),
            actions: last.readOnly ? [] : [create, manage],
            savePins: saveProfile,
            developmentCount: last.developmentCount,
          });
        })
        .catch((e) => problem(e.message));
    }
    byId("new-item").hidden = !!scope || !!last.readOnly;
    if (focused)
      rail
        .querySelector('[aria-label="' + CSS.escape(focused) + '"]')
        ?.focus({ preventScroll: true });
    // An empty collection scope must never make the entire parts catalog
    // look like the selection about to be edited.
    byId("parts-results").querySelector(".items-panel").hidden =
      !!scope && !group;

    // Share the directory toolbar without recreating its search, selection or
    // settings controls. An empty chooser must stay outside the hidden table.
    if (group)
      document
        .querySelector(".items-panel .ui-directory-toolbar")
        .prepend(head);
    else editor.before(head);
    head.replaceChildren();
    const summary = node("div", "", "parts-heading-row");
    if (scope) {
      const label = node("h2");
      label.append(chooser);
      summary.append(label);
    } else summary.append(node("h2", title));
    if (group && last.readOnly)
      summary.append(
        action("Compare with BOM", () => open("compare", { group })),
      );
    if (group && !last.readOnly) {
      const tools = node("div", "", "parts-collection-actions");
      const add = button("Add parts", () => open("members", { group }), {
        variant: "primary",
      });
      add.prepend(itemIcon("add"));
      const more = button("More");
      const menu = node("div", "", "collection-menu");
      menu.popover = "auto";
      more.popoverTargetElement = menu;
      menu.setAttribute("aria-label", "Collection actions");
      menu.setAttribute("role", "group");
      for (const [name, kind, path] of [
        [
          "Compare with BOM",
          "compare",
          "M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM14 3h7v7h-7z",
        ],
        ["Edit collection", "edit", "M4 16 17 3l4 4L8 20l-5 1Z M14 6l4 4"],
        [
          "Delete collection",
          "delete",
          "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
        ],
      ]) {
        const entry = action(name, () => {
          menu.hidePopover();
          open(kind, { group });
        });
        entry.prepend(itemIcon(kind, path));
        menu.append(entry);
      }
      menu.onkeydown = (event) => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const back = event.key === "ArrowUp";
        (back
          ? event.target.previousElementSibling || menu.lastChild
          : event.target.nextElementSibling || menu.firstChild
        ).focus();
      };
      menu.firstChild.autofocus = true;
      tools.append(add, more, menu);
      summary.append(tools);
    }
    if (!last.readOnly && data && view === "commonStock")
      summary.append(action("Choose parts", () => open("members")));
    if (scope || view === "commonStock") head.append(summary);
    if (group) {
      const count = index.sets.get(group.id).size;
      const info = node(
        "span",
        count + (count === 1 ? " part" : " parts"),
        "muted",
      );
      const owner =
        last.team && "Owner · " + collectionOwnerName(owners, group.ownerId);
      info.title = [owner, group.description].filter(Boolean).join(" · ");
      if (owner && group.ownerId) info.append(" · " + owner);
      summary.firstChild.after(info);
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
  function refresh(options, keepCollection) {
    close();
    last = options;

    data = options.data;
    const account = data?.account || options.personal?.account;
    const key = account && "bs-hide-development-" + account;
    if (key !== draftKey) {
      draftKey = key;
      hideDrafts.checked = !!key && readPreference(key) === true;
    }
    inventory = options.inventory;
    owners = collectionOwners(options);
    index = indexedParts(
      options.items,
      options.projects,
      data,
      options.personal,
    );
    // Drafts can be linked to collections, but have no stock identity.
    const drafts = new Set();
    for (const draft of options.drafts || []) {
      const key = organizationKey(draft);
      index.sets.get("all").add(key);
      index.records.set(key, draft);
      drafts.add(key);
    }
    if (drafts.size)
      for (const group of index.groups)
        for (const key of group.partIds) {
          if (!drafts.has(key)) continue;
          index.sets.get(group.id).add(key);
          if (!index.memberships.has(key)) index.memberships.set(key, []);
          index.memberships.get(key).push(group.name);
        }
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
    const category = keepCollection || params.get("category");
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
    draftsHidden = false;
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
    if ((scope || filter) && view !== mine && last.drafts?.length)
      items = items.concat(last.drafts);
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
    const query = filters.search.trim().toLowerCase();
    if (view === "all") {
      // Search the original drafts without changing the saved browsing preference.
      if (scope || filter || !last.drafts?.length) return items;
      draftsHidden = hideDrafts.checked && !query;
      return draftsHidden ? items : items.concat(last.drafts);
    }
    const keys = index.sets.get(view);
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
    // Older bookmarks can select a collection by category alone.
    get inCollections() {
      return !!scope;
    },
    get personalOrder() {
      return view === mine;
    },
    get emptyListMessage() {
      if (draftsHidden)
        return "Development parts are hidden. Search for a part or uncheck Hide development parts.";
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
