import { node } from "../workshop-ui.js";
import { action, edit, field, labeled, select } from "./controls.js";
import { MAX_DETAILS, supportedManufacturingPhoto } from "./model.js";

const types = [
  ["fixture", "Fixture"],
  ["tool", "Tool"],
  ["instructions", "Manufacturing instructions"],
  ["note", "Note"],
  ["photo", "Photo"],
];
const labels = new Map(types);

export function operationDetails(
  ctx,
  draft,
  op,
  { custom, onChange, entryDrafts, refresh },
) {
  const root = node("div", "", "mfg-details");
  if (custom) {
    const control = field(
      "Operation name",
      op.title,
      (title) => {
        op.title = title;
        draft.save();
        onChange();
      },
      { max: 80 },
    );
    root.append(edit(labeled("Operation name", control)));
  }
  const list = node("div", "", "mfg-entry-list");
  const next = action("Add", () => start());
  next.classList.add("mfg-entry-add");
  const nextRow = edit(node("div", "", "mfg-entry"));
  nextRow.append(next);
  root.append(list, nextRow);
  let activeForm;

  function start(existing = null) {
    if (activeForm) {
      activeForm.requestSubmit();
      if (entryDrafts.has(op.id)) return;
    }
    entryDrafts.set(op.id, {
      existing,
      kind: existing?.kind || "",
      value: existing?.value || "",
    });
    render(true);
  }
  function close() {
    entryDrafts.delete(op.id);
    render();
    next.focus();
  }
  function apply(state, value) {
    if (state.existing) state.existing.value = value;
    else op.details.push({ id: crypto.randomUUID(), kind: state.kind, value });
    close();
    if (!root.isConnected) refresh();
  }
  function render(focus = false) {
    activeForm = null;
    const state = entryDrafts.get(op.id);
    list.replaceChildren();
    for (const detail of op.details)
      list.append(
        state?.existing === detail ? editor(state, focus) : savedRow(detail),
      );
    if (state && !state.existing) list.append(editor(state, focus));
    nextRow.hidden = op.details.length >= MAX_DETAILS;
    next.disabled = !!state?.uploading;
  }
  function savedRow(detail) {
    const row = node("div", "", "mfg-entry");
    const label = labels.get(detail.kind);
    const value = node("div", "", "mfg-entry-content");
    if (detail.kind === "instructions") {
      const template = draft.templates.find((row) => row.id === detail.value);
      if (template)
        value.append(
          node("strong", template.name),
          node("div", template.text, "mfg-note-text"),
        );
    } else if (detail.kind === "photo") {
      const url =
        "/api/project-engine/projects/" +
        ctx.projectId +
        "/files/" +
        detail.value +
        "?inline=1";
      const link = node("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      const image = node("img", "", "mfg-photo");
      image.src = url;
      image.alt = op.title ? op.title + " operation photo" : "Operation photo";
      image.loading = "lazy";
      link.append(image);
      value.append(link);
    } else value.append(node("span", detail.value, "mfg-note-text"));
    const editEntry = action("Edit", () => start(detail));
    editEntry.setAttribute("aria-label", "Edit " + label.toLowerCase());
    editEntry.disabled = !!entryDrafts.get(op.id)?.uploading;
    const remove = action("Remove", () => {
      op.details = op.details.filter((entry) => entry !== detail);
      draft.save();
      render();
    });
    remove.setAttribute("aria-label", "Remove " + label.toLowerCase());
    row.append(
      node("span", label, "mfg-detail-label"),
      value,
      editEntry,
      remove,
    );
    return row;
  }
  function editor(state, focus) {
    const form = edit(node("form", "", "mfg-entry"));
    activeForm = form;
    if (state.existing)
      form.append(node("span", labels.get(state.kind), "mfg-detail-label"));
    else {
      const add = action("Add", close);
      add.classList.add("mfg-entry-add");
      add.setAttribute("aria-expanded", "true");
      const menu = select(
        "Add to operation",
        [["", "Choose…"], ...types],
        state.kind,
        (kind) => {
          Object.assign(state, {
            kind,
            value: "",
            file: null,
            name: "",
            text: "",
          });
          render(true);
        },
      );
      menu.required = true;
      form.append(add, menu);
    }
    const fields = node("div", "", "mfg-entry-content");
    const message = node("span", "", "mfg-entry-message");
    message.setAttribute("role", "status");
    if (state.kind === "photo") {
      const file = node("input");
      file.type = "file";
      file.accept =
        "image/jpeg,image/png,image/gif,image/webp,image/avif,image/heic,image/heif";
      file.setAttribute("aria-label", "Operation photo");
      message.textContent =
        state.file?.name || (state.existing ? "Replace photo" : "");
      file.addEventListener("change", () => {
        const chosen = file.files[0];
        state.file =
          chosen && supportedManufacturingPhoto(chosen.type) ? chosen : null;
        message.textContent =
          state.file?.name || (chosen ? "Choose a supported image file." : "");
      });
      fields.append(file);
    } else if (state.kind === "instructions") {
      state.value ||= draft.templates.length ? "" : "new";
      const picker = select(
        "Instruction template",
        [
          ["", "Choose a template"],
          ...draft.templates.map((row) => [row.id, row.name]),
          ["new", "New template…"],
        ],
        state.value,
        (id) => {
          state.value = id;
          render(true);
        },
      );
      picker.required = true;
      fields.append(picker);
      if (state.value === "new") {
        const name = field("Template name", state.name, null, {
          max: 120,
          required: true,
        });
        const text = field("Instructions", state.text, null, {
          kind: "textarea",
          max: 4000,
          required: true,
        });
        name.placeholder = "Template name";
        text.placeholder = "Instructions";
        name.addEventListener("input", () => {
          state.name = name.value;
        });
        text.addEventListener("input", () => {
          state.text = text.value;
        });
        fields.append(name, text);
      }
    } else if (state.kind) {
      const label = labels.get(state.kind);
      const control = field(
        label,
        state.value,
        null,
        state.kind === "note"
          ? { kind: "textarea", max: 2000, required: true }
          : { required: true },
      );
      control.placeholder = label;
      control.addEventListener("input", () => {
        state.value = control.value;
      });
      fields.append(control);
    }
    const done = action("Done");
    done.type = "submit";
    done.classList.add("mfg-entry-done");
    done.disabled = !state.kind;
    form.append(fields, done, action("Cancel", close), message);
    if (state.uploading) {
      for (const control of form.elements) control.disabled = true;
      message.textContent = "Finish the photo save to continue.";
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!state.kind || state.uploading) return;
      if (state.kind === "photo" && state.file) {
        state.uploading = true;
        render();
        draft.attachPhoto(state.file, (id) => apply(state, id));
        return;
      }
      let value = state.value.trim();
      if (!value) {
        message.textContent =
          state.kind === "photo" ? "Choose a photo." : "Enter a value.";
        return;
      }
      if (state.kind === "instructions" && value === "new") {
        const name = state.name?.trim(),
          text = state.text?.trim();
        if (!name || !text) {
          message.textContent = "Enter a template name and instructions.";
          return;
        }
        value = crypto.randomUUID();
        draft.addTemplate({ id: value, name, text });
      }
      apply(state, value);
      draft.save();
    });
    if (focus)
      queueMicrotask(() =>
        (
          fields.querySelector("input, textarea") ||
          fields.querySelector("select") ||
          form.querySelector("select")
        )?.focus(),
      );
    return form;
  }
  render();
  return root;
}
