import { pageById } from "./navigation-pages.js";
import { recordTabs } from "./record-tabs.js";
import { pagePin } from "./site-header.js";
import { node } from "./workshop-ui.js";

// Status filters narrow the current list. They don't create another navigation level.
export function registerFilter(label, names, selected, onChange) {
  const filter = node("select", "", "ui-control register-filter");
  filter.setAttribute("aria-label", label);
  names.forEach((name, i) => filter.add(new Option(name, String(i))));
  filter.selectedIndex = selected;
  filter.onchange = () => onChange(filter.selectedIndex);
  return filter;
}

function folder(button, { key, count }) {
  const box = node("div", "", "register-tab");
  button.setAttribute("aria-description", count + " open");
  // Keep the pin separate so pinning an inactive list doesn't change the view.
  box.append(button, pagePin(key));
  return box;
}

export function registerTabs(host, ctx, views, selected, editing = false) {
  const first = views[0].key;
  if (views.length === 1) {
    host.append(views[0].panel);
    ctx.setSection(first);
    return;
  }
  const container = node("div", "", "register-pages");
  host.append(container);
  const entries = views.map((view) => ({
    ...view,
    href: editing && view.key !== selected ? pageById.get(view.key).href : null,
    decorate: (button) => folder(button, view),
  }));
  const current = views.some((view) => view.key === selected)
    ? selected
    : first;
  // Remember the exact order and subsection we left. Back to that URL must
  // restore the mounted form, while a link to a different record still loads it.
  let active = current;
  const visited = new Map();
  container.activeHref = location.href;
  // Restore each mounted quote list's stage along with its search and filters.
  function choose(key, href = visited.get(key) ?? pageById.get(key).href) {
    const target = new URL(href, location.origin).href;
    if (target !== location.href) {
      visited.set(active, location.href);
      history.pushState(null, "", target);
    }
    container.activeHref = target;
    active = key;
    ctx.setSection(key);
  }
  const activate = recordTabs(
    container,
    pageById.get(first).label,
    entries,
    current,
    choose,
  );
  ctx.setSection(current);

  // Only list pages can switch panels in place. Editor links and Back
  // must go through the inventory router's unsaved work checks.
  if (editing) return;
  container.showRegister = (href) => {
    const match = views.find(
      ({ key }) =>
        new URL(pageById.get(key).href, location.origin).href === href ||
        (href === location.href && visited.get(key) === href),
    );
    if (!match) return false;
    // Rebuild only when a bookmark targets a different stage.
    const stage =
      new URL(href, location.origin).searchParams.get("stage") || "";
    if ((match.panel.dataset.stage || "") !== stage) return false;
    activate(match.key);
    choose(match.key, href);
    return true;
  };
}
