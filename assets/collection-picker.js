import { node } from "./workshop-ui.js";
import { itemIcon } from "./item-icon.js";
import { action, read } from "./prototype-queue.js";
import { loadPersonalLists, savePersonalLists } from "./personal-lists.js";

// Both tabs use the same profile and ordering. Development IDs are scoped so a
// development and a standard collection can never share a personal shortcut.
const developmentOption = (w) => ({
  id: "dev-" + w.id,
  development: w.id,
  name: w.name,
  number: w.number,
  ownerId: w.ownerId,
  count: w.items.length,
  search: w.items
    .map((p) => [p.name, p.details?.part_number].join(" "))
    .join(" "),
});
export function collectionPicker({
  host,
  trigger,
  group,
  all,
  development,
  personal,
  account,
  matches,
  owners,
  choose,
  actions,
  savePins,
  developmentCount,
}) {
  const panel = node("div", "", "parts-collection-picker");
  panel.popover = "auto";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Choose collection");
  panel.id = development ? "parts-developments" : "parts-all-collections";
  trigger.type = "button";
  trigger.setAttribute(
    "aria-label",
    "Switch collection, " + trigger.textContent,
  );
  trigger.popoverTargetElement = panel;
  const filter = node("input", "", "ui-control");
  filter.type = "search";
  filter.placeholder = "Filter collections";
  filter.setAttribute("aria-label", filter.placeholder);
  const owner = node("select", "", "ui-control");
  owner.setAttribute("aria-label", "Filter collections by owner");
  owner.add(new Option("All owners", ""));
  owner.add(new Option("Unassigned", ":none"));
  for (const p of owners?.values() || []) owner.add(new Option(p.name, p.id));
  const results = node("div", "", "collection-list");
  const notice = node("div", "", "muted");
  notice.setAttribute("role", "status");
  const footer = node("div", "", "collection-footer");
  for (const button of actions) {
    button.addEventListener("click", () => {
      if (panel.isConnected) panel.hidePopover();
    });
    footer.append(button);
  }
  const filters = node("details");
  const search = node("summary", "Filter collections");
  search.title = "Filter collections";
  search.setAttribute("aria-label", search.title);
  filters.append(search, filter);
  if (owners?.size) filters.append(owner);
  filters.ontoggle = () => {
    if (filters.open) filter.focus({ preventScroll: true });
    else filter.value = owner.value = "";
    paint();
  };
  panel.append(filters);
  panel.append(results, notice);
  if (actions.length) panel.append(footer);
  host.append(panel);
  let entries = development ? development.spaces.map(developmentOption) : all;
  let refreshing = false,
    loaded = false;
  let shortcut;
  function updateShortcut() {
    const current = entries.find((c) => c.id === group);
    if (!current || !trigger.isConnected) return;
    const focus = shortcut && document.activeElement === shortcut;
    shortcut?.remove();
    shortcut = pinFor(current);
    trigger.after(shortcut);
    if (focus) shortcut.focus({ preventScroll: true });
  }
  function pinFor(c) {
    const on = personal.collections.includes(c.id);
    const pin = action("", async () => {
      if (refreshing) return;
      refreshing = true;
      const next = {
        ...personal,
        collections: on
          ? personal.collections.filter((x) => x !== c.id)
          : [c.id, ...personal.collections],
      };
      try {
        if (savePins)
          await savePins(
            next,
            on ? "Collection unpinned." : "Collection pinned.",
          );
        else {
          personal = await savePersonalLists(next);
          notice.textContent = "";
          updateShortcut();
          paint();
        }
      } catch (e) {
        notice.textContent = e.message;
        if (pin === shortcut && trigger.isConnected) panel.showPopover();
      } finally {
        refreshing = false;
      }
    });
    pin.classList.add("collection-pin", "ui-button--quiet");
    pin.setAttribute("aria-label", (on ? "Unpin " : "Pin ") + c.name);
    pin.setAttribute("aria-pressed", String(on));
    pin.append(itemIcon("pin"));
    return pin;
  }
  if (personal && group && !development) {
    const current = all.find((c) => c.id === group);
    if (current) trigger.parentElement.after(pinFor(current));
  }
  function paint() {
    const pins = new Map((personal?.collections || []).map((id, i) => [id, i]));
    const query = filter.value.trim().toLowerCase();
    const visible = entries.filter((c) => {
      if (owner.value && (c.ownerId || ":none") !== owner.value) return false;
      if (!query) return true;
      if (!c.development) return matches(c, query);
      const haystack = [
        c.name,
        c.number,
        c.search,
        owners?.get(c.ownerId)?.name,
      ]
        .join(" ")
        .toLowerCase();
      return query.split(/\s+/).every((v) => haystack.includes(v));
    });
    const pinned = visible
      .filter((c) => pins.has(c.id))
      .sort((a, b) => pins.get(a.id) - pins.get(b.id));
    const others = visible.filter((c) => !pins.has(c.id));
    results.replaceChildren();
    search.replaceChildren(
      pinned.length && !filters.open ? "Pinned" : search.title,
      itemIcon("search"),
    );
    if (pinned.length && !filters.open)
      search.append(node("span", pinned.length));
    for (const [title, groups] of [
      ["Pinned", pinned],
      [development ? "Other developments" : "Other collections", others],
    ]) {
      if (!groups.length) continue;
      if (pinned.length && (filters.open || groups !== pinned)) {
        const label = node("strong", title, "collection-label");
        if (groups === pinned) label.append(node("span", pinned.length));
        results.append(label);
      }
      for (const c of groups) {
        const row = node("div", "", "collection-option");
        const select = action("", () => {
          panel.hidePopover();
          if (c.development && !development)
            location.assign(
              "/items.html?view=development&design=" +
                encodeURIComponent(c.development),
            );
          else choose(c.development || c.id);
        });
        select.className = "parts-shortcut";
        select.setAttribute("aria-label", c.name);
        if (c.id === group) select.setAttribute("aria-current", "page");
        select.append(
          node("span", [c.number, c.name].filter(Boolean).join(" · ")),
        );
        if (c.id === group) select.append(itemIcon("check", "M4 12l6 6L20 6"));
        const count = c.count ?? c.partIds.length;
        select.title = count + (count === 1 ? " part" : " parts");
        row.append(select);
        if (personal) row.prepend(pinFor(c));
        results.append(row);
      }
    }
    if (!visible.length)
      results.append(
        node(
          "p",
          query || owner.value
            ? "No matching collections."
            : "No collections yet.",
          "muted",
        ),
      );
  }
  filter.oninput = owner.onchange = paint;
  panel.onbeforetoggle = (e) => {
    if (e.newState !== "open") return;
    const r = trigger.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12,
      // Keep the tabs clear when a small list fits below the trigger.
      preferred = Math.min(365, 88 + 38 * (entries.length + actions.length)),
      up = below < preferred && r.top > below;
    const width = Math.min(
      innerWidth - 16,
      innerWidth < 540 ? innerWidth - 16 : Math.max(220, r.width),
    );
    panel.style.width = width + "px";
    panel.style.left =
      Math.max(8, Math.min(r.left, innerWidth - width - 8)) + "px";
    panel.style.top = up ? "auto" : Math.max(8, r.bottom + 4) + "px";
    panel.style.bottom = up
      ? Math.max(8, innerHeight - r.top + 4) + "px"
      : "auto";
    panel.style.maxHeight =
      Math.max(128, Math.min(innerHeight * 0.62, up ? r.top - 12 : below)) +
      "px";
    paint();
  };
  panel.ontoggle = () => {
    if (!panel.matches(":popover-open")) return;
    if (filters.open) filter.focus({ preventScroll: true });
    void load();
  };
  // The active development has a pin even before the picker opens.
  if (development && group) void load();
  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      if (development) {
        const lists = await loadPersonalLists();
        if (lists.account !== account)
          throw Error("Reload Parts to see your pins.");
        personal = lists;
        updateShortcut();
      } else if (developmentCount) {
        const data = await read();
        if (data.owner !== account)
          throw Error("Reload Parts to see developments.");
        entries = [...all, ...data.spaces.map(developmentOption)];
      }
      notice.textContent = "";
      paint();
    } catch (e) {
      loaded = false;
      notice.textContent = e.message;
    }
  }
}
