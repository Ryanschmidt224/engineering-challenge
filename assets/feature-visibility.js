// Only nonsensitive feature flags are shared with task-only pages.
const keys = ["inventory", "purchasing", "team", "production", "automation"];
const flags = (value) =>
  Object.fromEntries(keys.map((key) => [key, value?.[key] !== false]));
// An unresolved request is different from a configured legacy workspace.
// The header can wait for confirmation before exposing optional links.
const defaults = flags();
let current;
export const featureVisibility = (pending = defaults) => current ?? pending;

// Carry only the menu switches across a same-tab navigation. A hint can
// paint links or start a read, but never authorizes a control or a write.
const menuKey = "bs-next-menu";
const route = (path) => path.replace(/\.html$|\/$/, "");
let previous;
export function previousFeatureVisibility() {
  if (previous !== undefined) return previous;
  previous = null;
  try {
    const saved = sessionStorage.getItem(menuKey);
    sessionStorage.removeItem(menuKey);
    if (!saved) return null;
    const { path, expires, menu } = JSON.parse(saved);
    if (
      path === route(location.pathname) &&
      expires > Date.now() &&
      keys.every((key) => typeof menu?.[key] === "boolean")
    )
      previous = flags(menu);
  } catch {}
  return previous;
}

export function rememberMenu(event) {
  if (
    event.button !== 0 ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  const link = event.target.closest("a");
  if (!link || link.origin !== location.origin || link.target) return;
  const path = route(link.pathname);
  if (path === route(location.pathname) && link.search === location.search)
    return;
  const menu = current ?? previousFeatureVisibility();
  if (!menu) return;
  try {
    sessionStorage.setItem(
      menuKey,
      JSON.stringify({ path, expires: Date.now() + 15000, menu }),
    );
  } catch {}
}

export function applyFeatureVisibility(value) {
  const next = flags(value);
  if (typeof document !== "undefined" && document.documentElement?.dataset) {
    for (const key of keys)
      document.documentElement.dataset[key] = next[key] ? "on" : "off";
  }
  if (current && keys.every((key) => current[key] === next[key])) return;
  current = next;
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("feature-visibility-changed", { detail: current }),
    );
}
