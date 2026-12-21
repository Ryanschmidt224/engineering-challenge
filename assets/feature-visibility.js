// Only nonsensitive feature flags are shared with task-only pages.
const keys = ["inventory", "purchasing", "team", "production", "automation"];
const flags = (value) =>
  Object.fromEntries(keys.map((key) => [key, value?.[key] !== false]));
let current = flags();
export const featureVisibility = () => current;

export function applyFeatureVisibility(value) {
  const next = flags(value);
  if (typeof document !== "undefined" && document.documentElement?.dataset) {
    for (const key of keys)
      document.documentElement.dataset[key] = next[key] ? "on" : "off";
  }
  if (keys.every((key) => current[key] === next[key])) return;
  current = next;
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("feature-visibility-changed", { detail: current }),
    );
}
