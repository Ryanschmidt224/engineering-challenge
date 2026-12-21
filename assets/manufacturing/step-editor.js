import { node } from "../workshop-ui.js";
import { action, edit, field } from "./controls.js";
import { MAX_DETAILS } from "./model.js";

export function focusStepEditor(form) {
  if (!form) return false;
  for (let parent = form.parentElement; parent; parent = parent.parentElement)
    if (parent.tagName === "DETAILS") parent.open = true;
  form.querySelector("input").focus();
  return true;
}

// Each step is a procedure in its original operation or named setup. The
// ordinary autosave, review and release paths therefore see the same edit.
export function stepEditor(onSave, refresh) {
  let current;
  const busy = () => focusStepEditor(current);
  function open(container, source, entry) {
    if (busy()) return;
    const detail = entry?.detail;
    const form = edit(node("form", "", "setup-step-editor"));
    current = form;
    form.dataset.unsavedPageEdit = "";
    function input(label, value, max, required = false, multi = false) {
      const wrapper = node("label");
      const control = field(label, value, null, {
        max,
        required,
        kind: multi ? "textarea" : "text",
      });
      wrapper.append(node("span", label), control);
      form.append(wrapper);
      return control;
    }
    const title = input(
      "Title",
      detail?.title || (detail ? "Instructions" : ""),
      120,
      true,
    );
    const hint = input("Checklist Note", detail?.checklistNote, 50);
    const body = input("Detailed Note", detail?.value, 4000, false, true);
    const actions = node("div", "", "setup-step-actions");
    const submit = action("Save step");
    submit.type = "submit";
    const close = () => {
      current = null;
      refresh();
    };
    function commit(item, delta = 0) {
      const rows = source.details;
      if (!detail) {
        if (rows.length >= MAX_DETAILS) return;
        rows.push(item);
      } else {
        const at = rows.indexOf(detail);
        if (at < 0) return;
        rows.splice(at, 1);
        if (item) rows.splice(at + delta, 0, item);
      }
      onSave(entry, item);
      close();
    }
    function save(delta) {
      if (!title.value.trim()) {
        title.setCustomValidity("Enter a step title.");
        title.reportValidity();
        return;
      }
      commit(
        {
          id: detail?.id || crypto.randomUUID(),
          kind: "procedure",
          title: title.value.trim(),
          checklistNote: hint.value.trim(),
          value: body.value.trim(),
        },
        delta,
      );
    }
    title.oninput = () => title.setCustomValidity("");
    actions.append(submit, action("Cancel", close));
    if (detail) {
      const index = source.details.indexOf(detail);
      if (index > 0) actions.append(action("Move up", () => save(-1)));
      if (index < source.details.length - 1)
        actions.append(action("Move down", () => save(1)));
      actions.append(
        action("Remove step", () => {
          actions.replaceChildren(
            action("Confirm removal", () => commit(null)),
            action("Keep step", close),
          );
        }),
      );
    }
    form.append(actions);
    form.onsubmit = (e) => {
      e.preventDefault();
      save(0);
    };
    form.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        form.requestSubmit();
      }
    };
    container.append(form);
    title.focus();
  }
  return { open, busy };
}
