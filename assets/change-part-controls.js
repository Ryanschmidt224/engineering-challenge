import { readControl } from "./part-page-mode.js";
import { field, node, checkbox } from "./workshop-ui.js";
import { projectPhotoUrl } from "./project-photo-urls.js";

// Sending a question or response does not edit the part definition. These
// controls remain accessible to the owner when viewing the saved design.
export const action = (title, run, variant = "") =>
  readControl(window.BSUI.button(title, run, { variant }));
export function control(label, value = "", options = {}, update = () => {}) {
  const row = field(label, value, update, options),
    input = readControl(row.lastChild);
  if (input.tagName === "TEXTAREA") {
    input.rows = 2;
    input.maxLength = options.maxLength || 4000;
  }
  return row;
}
export function toggle(label, value, update) {
  const row = checkbox(label, value, update);
  readControl(row.firstChild);
  return row;
}
export function editor(title, submit, save, cancel) {
  const form = node("form", "", "ui-editor-fields change-form"),
    headline = node("h3", title),
    fields = node("div", "", "change-form-fields"),
    actions = bar(),
    error = node("p", "", "error");
  error.setAttribute("role", "alert");
  const button = action(submit, () => form.requestSubmit(), "primary");
  actions.append(button);
  if (cancel) actions.append(action("Cancel", cancel));
  form.append(headline, fields, error, actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (form.hasAttribute("aria-busy")) return;
    const controls = Array.from(form.elements).filter((row) => !row.disabled);
    form.setAttribute("aria-busy", "true");
    error.textContent = "";
    const label = button.textContent;
    button.textContent = "Saving…";
    try {
      const pending = save();
      for (const row of controls) row.disabled = true;
      await pending;
    } catch (problem) {
      error.textContent = problem.message;
      error.scrollIntoView({ block: "nearest" });
    } finally {
      form.removeAttribute("aria-busy");
      button.textContent = label;
      for (const row of controls) row.disabled = false;
    }
  };
  return { form, fields, actions, button };
}

export function photos(ctx, ids) {
  if (!ids?.length) return null;
  const row = node("div", "", "change-photos");
  for (const [i, id] of ids.entries()) {
    const image = node("img");
    image.alt = "Marked detail " + (i + 1);
    image.loading = "lazy";
    image.src = projectPhotoUrl(ctx.projectId, id, "thumb");
    const button = action("", () => window.BSPhotoViewer.open(image));
    button.title = "Enlarge marked detail " + (i + 1);
    button.append(image);
    row.append(button);
  }
  return row;
}

export function operations(scope, optional = true) {
  return [
    { value: "", label: optional ? "Part overall" : "Select operation" },
    ...scope.operations.map(({ id, title }, i) => ({
      value: id,
      label: i + 1 + ". " + title,
    })),
  ];
}
export function people(scope) {
  return scope.people
    .filter((p) => !p.archived)
    .map(({ id, name }) => ({ value: id, label: name }));
}
export function bar(...children) {
  const row = node("div", "", "change-buttons");
  row.append(...children.filter(Boolean));
  return row;
}
