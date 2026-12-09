import { checkbox, node } from "./workshop-ui.js";

const label = "Needs attention";

export function attentionFlag({ decorative = false } = {}) {
  const icon = node("span", "⚐", "attention-flag");
  if (decorative) icon.setAttribute("aria-hidden", "true");
  else {
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", label);
    icon.title = label;
  }
  return icon;
}

export function attentionIndicator() {
  const indicator = node("span", "", "attention-indicator");
  indicator.append(attentionFlag({ decorative: true }), label);
  return indicator;
}

export function attentionCheckbox(value, update) {
  const control = checkbox(label, value, update);
  control.classList.add("attention-checkbox");
  control.firstElementChild.after(attentionFlag({ decorative: true }));
  return control;
}
