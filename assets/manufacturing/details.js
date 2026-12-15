import { projectPhotoUrl } from "../project-photo-urls.js";
import { node } from "../workshop-ui.js";
import { action, edit, field, labeled, select } from "./controls.js";
import {
  MAX_DETAILS,
  MAX_INSTRUCTION_PHOTOS,
  supportedManufacturingPhoto,
} from "./model.js";

const types = [
  ["fixture", "Fixture"],
  ["document", "Linked Document"],
  ["note", "Note"],
  ["photo", "Photo"],
  ["instructions", "Manufacturing Instructions"],
];
const labels = new Map([...types, ["tool", "Tool"]]);
const cncSetup = [
  "Job: part number, drawing revision, program, stock, and machine",
  "Workholding: fixture or vise, part orientation, and clamping. Add a setup photo.",
  "Tools: tool list, holder, stickout, and offset notes",
  "Work offset: datum and location. Add a photo showing the datum.",
  "Program check: verify the program, offsets, and clearances before the first run",
  "First article: critical dimensions, inspection method, and acceptance criteria",
].join("\n\n");
const photoTypes =
  "image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif";

export function operationDetails(
  ctx,
  draft,
  op,
  { custom, onChange, onDetailsChange, entryDrafts, refresh },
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
      photoIds: [...(existing?.photoIds || [])],
      photos: [],
    });
    render(true);
  }
  function close() {
    entryDrafts.delete(op.id);
    render();
    next.focus();
  }
  function apply(state, value) {
    const detail = state.existing || {
      id: crypto.randomUUID(),
      kind: state.kind,
    };
    detail.value = value;
    if (state.kind === "instructions") {
      if (state.photoIds.length) detail.photoIds = state.photoIds;
      else delete detail.photoIds;
    }
    if (!state.existing) op.details.push(detail);
    close();
    onDetailsChange();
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
  function photoLink(id, description) {
    const link = node("a");
    link.href = projectPhotoUrl(ctx.projectId, id);
    link.target = "_blank";
    link.rel = "noopener";
    const image = node("img", "", "mfg-photo");
    image.alt = description;
    image.loading = "lazy";
    image.src = link.href + "&size=thumb";
    link.append(image);
    return link;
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
      for (const [index, id] of (detail.photoIds || []).entries())
        value.append(photoLink(id, "Setup photo " + (index + 1)));
    } else if (detail.kind === "photo") {
      value.append(
        photoLink(
          detail.value,
          op.title ? op.title + " operation photo" : "Operation photo",
        ),
      );
    } else if (detail.kind === "document") {
      const link = node("a", detail.value, "mfg-note-text");
      link.href = detail.value;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      value.append(link);
    } else value.append(node("span", detail.value, "mfg-note-text"));
    const editEntry = action("Edit", () => start(detail));
    editEntry.setAttribute("aria-label", "Edit " + label.toLowerCase());
    editEntry.disabled = !!entryDrafts.get(op.id)?.uploading;
    const remove = action("Remove", () => {
      op.details = op.details.filter((entry) => entry !== detail);
      draft.save();
      render();
      onDetailsChange();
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
            photoIds: [],
            photos: [],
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
          ["cnc", "Start from CNC mill setup"],
          ["new", "New template…"],
        ],
        state.value,
        (id) => {
          state.value = id === "cnc" ? "new" : id;
          if (id === "cnc") {
            state.name = "CNC mill setup";
            state.text = cncSetup;
          }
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
      for (const [index, id] of state.photoIds.entries()) {
        const row = node("div", "", "mfg-entry");
        const remove = action("Remove photo", () => {
          state.photoIds = state.photoIds.filter((photo) => photo !== id);
          render();
        });
        row.append(photoLink(id, "Saved setup photo " + (index + 1)), remove);
        fields.append(row);
      }
      const imports = node("input");
      imports.type = "file";
      imports.accept = photoTypes;
      imports.multiple = true;
      imports.setAttribute("aria-label", "Import setup photos");
      imports.addEventListener("change", () => {
        const chosen = [...imports.files];
        const remaining = MAX_INSTRUCTION_PHOTOS - state.photoIds.length;
        if (
          chosen.length > remaining ||
          chosen.some((file) => !supportedManufacturingPhoto(file.type))
        ) {
          imports.value = "";
          message.textContent =
            "Choose up to " + remaining + " supported photos.";
          return;
        }
        state.photos = chosen;
        message.textContent = chosen.map((file) => file.name).join(", ");
      });
      message.textContent = state.photos.map((file) => file.name).join(", ");
      fields.append(labeled("Import setup photos", imports));
    } else if (state.kind) {
      const label = labels.get(state.kind);
      const control = field(
        label,
        state.value,
        null,
        state.kind === "note"
          ? { kind: "textarea", max: 2000, required: true }
          : state.kind === "document"
            ? { kind: "url", max: 2048, required: true }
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
      if (state.kind === "document") {
        let url;
        try {
          url = new URL(value);
        } catch {}
        if (
          !url ||
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password
        ) {
          message.textContent = "Enter an HTTP or HTTPS document link.";
          return;
        }
        value = url.href;
      }
      let template;
      if (state.kind === "instructions" && value === "new") {
        const name = state.name?.trim(),
          text = state.text?.trim();
        if (!name || !text) {
          message.textContent = "Enter a template name and instructions.";
          return;
        }
        value = crypto.randomUUID();
        template = { id: value, name, text };
      }
      const save = () => {
        if (template) draft.addTemplate(template);
        apply(state, value);
      };
      if (state.kind === "instructions" && state.photos.length) {
        state.uploading = true;
        render();
        const photos = state.photos;
        for (const [index, file] of photos.entries())
          draft.attachPhoto(file, (id) => {
            state.photoIds.push(id);
            if (index === photos.length - 1) save();
          });
      } else {
        save();
        draft.save();
      }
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
