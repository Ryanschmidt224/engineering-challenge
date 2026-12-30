import { itemIcon } from "./item-icon.js";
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

function folder(button, { key, count, icon }) {
  const box = node("div", "", "register-tab");
  const badge = node("span", count + " open", "register-count");
  badge.setAttribute("aria-hidden", "true");
  button.setAttribute("aria-description", badge.textContent);
  button.prepend(itemIcon(icon));
  button.append(badge);
  // Keep the pin separate so pinning an inactive list doesn't change the view.
  box.append(button, pagePin(key));
  return box;
}

export function registerTabs(host, ctx, views, selected) {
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
    decorate: (button) => folder(button, view),
  }));
  const current = views.some((view) => view.key === selected)
    ? selected
    : first;
  function choose(key) {
    const { href } = pageById.get(key);
    if (new URL(href, location.origin).href !== location.href)
      history.pushState(null, "", href);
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

  // Only handle exact register links in place. Record URLs and editor leave
  // guards still go through the inventory router.
  container.showRegister = (href) => {
    const match = views.find(
      ({ key }) =>
        new URL(pageById.get(key).href, location.origin).href === href,
    );
    if (!match) return false;
    activate(match.key);
    choose(match.key);
    return true;
  };
}
