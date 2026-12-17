import { featureVisibility } from "../feature-visibility.js";

// Keep the underlying operation locks intact even when their editor is hidden.
export const orderHelp =
  "Turn on Show purchasing in Website Settings to continue.";

export function orderAction() {
  return featureVisibility().purchasing
    ? "Create a PO or mark ordered in General."
    : "Mark ordered in General.";
}

export function hiddenAction(kind) {
  const { inventory, purchasing } = featureVisibility();
  if (kind === "buy" && !purchasing) return "Show purchasing";
  if (kind === "stock" && !inventory) return "Show inventory";
}

export function stepLabel(step) {
  return hiddenAction(step.kind) ? "Hidden step" : step.label;
}

export function routeRequirement(steps) {
  const needed = new Set(
    steps.map((step) => hiddenAction(step.kind)).filter(Boolean),
  );
  return needed.size
    ? "Turn on " +
        [...needed].join(" and ") +
        " in Website Settings to continue."
    : "";
}
