import { itemIcon } from "./item-icon.js";
import { listProfile } from "./personal-lists.js";
import { partLists } from "./parts-navigation.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

function tab(name, destination, selected, icon, count) {
  const link = typeof destination === "string";
  const control = node(link ? "a" : "button");
  if (link) control.href = destination;
  else {
    control.type = "button";
    control.onclick = destination;
    control.setAttribute("aria-pressed", String(selected));
  }
  control.setAttribute("aria-label", name);
  if (selected) control.setAttribute("aria-current", "page");
  if (icon) control.append(itemIcon(icon));
  control.append(node("span", name));
  if (count != null) {
    control.append(node("small", String(count)));
    control.setAttribute("aria-description", String(count));
  }
  return control;
}

// Move the actual controls so links, counts and focus behavior stay identical
// at every width. The active view always stays outside the overflow menu.
const observers = new WeakMap();
function fitLists(host, row) {
  const controls = [...row.children];
  const more = node("details", "", "parts-more");
  const summary = node("summary", "More");
  summary.setAttribute("role", "button");
  const options = node("div", "", "parts-popup");
  more.append(summary, options);
  more.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    more.open = false;
    summary.focus();
  };
  more.onfocusout = (event) => {
    if (!more.contains(event.relatedTarget)) more.open = false;
  };
  let prior;
  function fit() {
    if (prior === row.clientWidth || !row.clientWidth) return;
    prior = row.clientWidth;
    more.open = false;
    if (more.parentElement) row.replaceChildren(...controls);
    if (row.scrollWidth <= prior + 1) return;
    row.append(more);
    for (let i = controls.length - 1; i >= 0; i--) {
      if (row.scrollWidth <= prior + 1) break;
      if (!controls[i].hasAttribute("aria-current"))
        options.prepend(controls[i]);
    }
  }
  const observer = new ResizeObserver(fit);
  observer.observe(row);
  observers.set(host, observer);
  fit();
}

// A personal collection belongs to the previous list profile. A shared
// collection bookmark, by contrast, should keep pointing to that collection.
function switchPersonalList() {
  const url = new URL(location.href);
  url.searchParams.delete("category");
  url.searchParams.set("view", "collections");
  url.searchParams.set("collectionList", "my");
  location.replace(url);
}

function profiles(personal, workspaces, scope) {
  const tools = node("div", "", "parts-profile");
  if (workspaces) tools.append(workspaces);
  if (personal)
    tools.append(
      listProfile(personal, scope === "my" ? switchPersonalList : undefined)
        .label,
    );
  const settings = node("a", "", "ui-button ui-button--small");
  settings.href = "/items.html?view=my-settings";
  settings.setAttribute("aria-label", "My settings");
  settings.append(itemIcon("settings"), node("span", "My settings"));
  tools.append(settings);
  return tools;
}

function collectionTabs(row, { scope, switchScope, index, readOnly, open }) {
  row.append(
    tab(
      "My collections",
      () => switchScope("my"),
      scope === "my",
      "person",
      index.myGroups.length,
    ),
    tab(
      "All collections",
      () => switchScope("all"),
      scope === "all",
      "folder",
      index.groups.length,
    ),
  );
  if (readOnly) return;
  const actions = node("div", "", "parts-collection-actions");
  for (const [kind, label, icon] of [
    ["manage", "Manage collections", "settings"],
    ["new", "New collection", "add"],
  ]) {
    const b = button(label, () => open(kind), {
      small: true,
      variant: "quiet",
    });
    b.prepend(itemIcon(icon));
    actions.append(b);
  }
  row.append(actions);
}

export function renderPartsTabs(host, options) {
  const {
    active,
    personal,
    inventory,
    choose,
    showLists,
    showCollections,
    index,
    workspaces,
    developmentCount,
  } = options;
  const collections = active === "collections";
  const catalog = active === "catalog";
  const top = node("div", "", "parts-tab-header");
  const groups = node("div", "", "trade-tabs parts-groups");
  const row = node("div", "", "trade-tabs parts-lists");
  groups.append(
    tab("Part lists", showLists || "/items.html", !collections && !catalog),
  );
  if (showCollections !== null)
    groups.append(
      tab(
        "Collections",
        showCollections || "/items.html?view=collections",
        collections,
      ),
    );
  groups.append(
    tab("Categories & families", "/workshop.html?from=parts", catalog),
  );
  const tools = profiles(personal, workspaces, options.scope);
  if (options.heading) tools.prepend(options.heading);
  top.append(groups, tools);
  host.classList.add("parts-tabs");
  host.setAttribute("aria-label", "Part views");
  observers.get(host)?.disconnect();
  host.replaceChildren(top);
  if (catalog) return;
  host.append(row);
  if (collections) return collectionTabs(row, options);

  for (const [id, name, icon] of partLists) {
    if (id === "tools" && active !== id) continue;
    if (id === "commonStock" && !inventory) continue;
    const href =
      id === "all"
        ? "/items.html"
        : "/items.html?" + new URLSearchParams({ category: id });
    row.append(
      tab(
        name,
        choose ? () => choose(id) : href,
        active === id,
        icon,
        index?.sets.get(id).size,
      ),
    );
  }
  row.append(
    tab(
      "Development",
      "/items.html?view=development",
      active === "development",
      "development",
      developmentCount,
    ),
  );
  if (options.picker) host.append(options.picker);
  fitLists(host, row);
}
