import { node } from "./workshop-ui.js";
import { beginActivity } from "./activity-feedback.js";

const { button } = window.BSUI;
export const lineTitle = (line) =>
  [line.sku, line.description].filter(Boolean).join(" - ");
export const remaining = (line) =>
  Number((line.quantity - line.received).toFixed(4));

export function field(parent, caption, input, value = "") {
  const label = node("label", caption, "purchase-field");
  input.classList.add("ui-control");
  input.setAttribute("aria-label", caption);
  input.value = value ?? "";
  label.append(input);
  parent.append(label);
  return input;
}

export function quantityUnit(input, unit, positive = false) {
  const pieces = unit?.normalize("NFKC").trim().toLowerCase() === "pcs";
  input.inputMode = pieces ? "numeric" : "decimal";
  input.step = pieces ? "1" : "0.0001";
  // HTML validates the step relative to min. Keep the base integral for pcs.
  input.min = positive ? input.step : "0";
}

export function qtyField(parent, caption, value, max = 1e9, unit) {
  const input = node("input");
  input.type = "number";
  quantityUnit(input, unit);
  input.max = String(max);
  return field(parent, caption, input, value);
}

// Both inventory and My tasks use this form. Only the caller owns the command,
// its revision and retries. Keep fields intact if the save fails.
export function purchaseForm({
  title,
  submitLabel,
  content,
  collect,
  save,
  wide = false,
}) {
  const dialog = node(
    "dialog",
    "",
    wide ? "purchase-form purchase-form--wide" : "purchase-form",
  );
  const form = node("form"),
    actions = node("div"),
    error = node("p", "", "purchase-error");
  const cancel = button("Cancel", () => dialog.close());
  const submit = button(submitLabel, null, { variant: "primary" });
  submit.type = "submit";
  error.setAttribute("role", "alert");
  actions.append(error, cancel, submit);
  window.BSConfirmation.frame(dialog, { title, content, actions, form });
  let saved = false;
  dialog.oncancel = (event) => {
    if (submit.disabled) event.preventDefault();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    error.textContent = "";
    let payload;
    try {
      payload = collect();
    } catch (cause) {
      error.textContent = cause.message;
      return;
    }
    const active = Array.from(form.elements).filter((el) => !el.disabled);
    for (const control of active) control.disabled = true;
    const finish = beginActivity(dialog, "Saving…");
    try {
      await save(payload);
      saved = true;
      dialog.close();
    } catch (cause) {
      error.textContent =
        cause.message ||
        "Save unconfirmed. Review the order before trying again.";
    } finally {
      finish();
      for (const control of active) control.disabled = false;
    }
  };
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(saved);
    };
  });
}
