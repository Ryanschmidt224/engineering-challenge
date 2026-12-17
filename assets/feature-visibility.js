// The owner settings and the limited My tasks response both supply these flags.
// No account or project data is persisted on the device.
let current = { inventory: true, purchasing: true };
export const featureVisibility = () => current;

export function applyFeatureVisibility(value) {
  const next = {
    inventory: value?.inventory !== false,
    purchasing: value?.purchasing !== false,
  };
  if (
    current.inventory === next.inventory &&
    current.purchasing === next.purchasing
  )
    return;
  current = next;
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("feature-visibility-changed", { detail: current }),
    );
}
