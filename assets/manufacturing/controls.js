import { node } from "../workshop-ui.js";
import { readControl } from "../part-page-mode.js";

export function stamp(at) {
  return new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export const edit = (control) => {
  control.dataset.pageEdit = "";
  return control;
};
export const action = (label, run, { read = false } = {}) => {
  const control = node("button", label, "mfg-action");
  control.type = "button";
  if (run) control.addEventListener("click", run);
  return read ? readControl(control) : edit(control);
};
export function childCount(control) {
  const badge = node("span", "", "mfg-child-count");
  badge.setAttribute("aria-hidden", "true");
  control.append(badge);
  return (entries, setups = 0) => {
    const count = entries + setups;
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : "";
    control.title = [
      entries ? entries + (entries === 1 ? " entry" : " entries") : "",
      setups ? setups + (setups === 1 ? " setup" : " setups") : "",
    ]
      .filter(Boolean)
      .join(", ");
  };
}
export function field(
  label,
  value,
  update,
  { kind = "text", max = 180, disabled = false, required = false } = {},
) {
  const control = node(kind === "textarea" ? "textarea" : "input");
  control.setAttribute("aria-label", label);
  control.value = value ?? "";
  control.disabled = disabled;
  control.required = required;
  if (kind !== "textarea") control.type = kind === "whole" ? "number" : kind;
  if (kind === "number" || kind === "whole") {
    control.min = kind === "whole" && label === "Estimate quantity" ? "1" : "0";
    control.max = String(kind === "whole" ? 100000 : 10000000);
    control.step = kind === "whole" ? "1" : "any";
    control.inputMode = kind === "whole" ? "numeric" : "decimal";
  } else if (kind !== "date") control.maxLength = max;
  if (update) {
    let previous = control.value;
    control.addEventListener("change", () => {
      if (control.reportValidity()) {
        previous = control.value;
        update(
          control.type === "number"
            ? control.value === ""
              ? null
              : control.valueAsNumber
            : control.value.trim(),
        );
      } else control.value = previous;
    });
  }
  return edit(control);
}
export function select(label, options, value, change) {
  const control = node("select");
  control.setAttribute("aria-label", label);
  for (const [key, label] of options) {
    const option = node("option", label);
    option.value = key;
    control.append(option);
  }
  control.value = value;
  if (change) control.addEventListener("change", () => change(control.value));
  return edit(control);
}
export function cell(label, control, value, disabled) {
  const wrap = node("div", "", "mfg-cell");
  const reading = node("span", value ?? "", "mfg-read-cell");
  reading.title = label + (value != null && value !== "" ? " · " + value : "");
  if (disabled) reading.classList.add("mfg-unavailable");
  wrap.append(control, reading);
  return wrap;
}
export const dateText = (date) =>
  new Date(date + "T12:00:00").toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
export function labeled(label, control) {
  const wrap = node("label", "", "mfg-field");
  wrap.append(node("span", label), control);
  return wrap;
}
export function compactTime(minutes) {
  if (minutes === null) return "—";
  const round = Math.round(minutes * 10) / 10,
    hours = Math.floor(round / 60);
  const rest = Math.round((round % 60) * 10) / 10;
  return (hours ? hours + " h " : "") + rest + " min";
}
