import { projectPhotoUrl } from "../project-photo-urls.js";
import { node } from "../workshop-ui.js";
import { action, edit, field, labeled, select } from "./controls.js";
import { icon } from "./icons.js";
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
const labels = new Map([
  ...types,
  ["tool", "Tool"],
  ["procedure", "Instructions"],
]);
const detailIcons = {
  fixture: "box",
  tool: "box",
  document: "link",
  note: "note",
};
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

function group(name, symbol, empty) {
  const row = node("div", "", "mfg-detail-group");
  const label = node("span", name, "mfg-detail-heading");
  label.prepend(icon(symbol));
  const body = node("div", "", "mfg-detail-body");
  row.append(label, body);
  if (empty) edit(row);
  return { row, body };
}

function entryAction(label, symbol, run) {
  const button = action("", run);
  button.title = label;
  button.setAttribute("aria-label", label);
  button.classList.add("mfg-detail-action");
  button.append(icon(symbol));
  return button;
}

export function operationDetails(
  ctx,
  draft,
  op,
  { onDetailsChange, entryDrafts, refresh, inlineSteps = false },
) {
  const root = node("div", "", "mfg-details");
  const list = node("div", "", "mfg-entry-list");
  const next = action("Add detail", () => start());
  const instructions = action("Add instructions", () =>
    start(null, "procedure"),
  );
  for (const button of [next, instructions]) {
    button.classList.add("mfg-entry-add");
    button.prepend(icon("plus"));
  }
  const setupActions = edit(node("span", "", "mfg-setup-actions"));
  root.append(list);
  let activeForm;

  function start(existing = null, kind = existing?.kind || "") {
    if (activeForm) {
      activeForm.requestSubmit();
      if (entryDrafts.has(op.id)) return;
    }
    if (!existing && op.details.length >= MAX_DETAILS) return;
    entryDrafts.set(op.id, {
      existing,
      kind,
      name: existing?.name || "",
      title: existing?.title || "",
      checklistNote: existing?.checklistNote || "",
      value: existing?.value || "",
      photoIds: [...(existing?.photoIds || [])],
      photos: [],
    });
    render(true);
    draft.update();
  }
  function close() {
    entryDrafts.delete(op.id);
    render();
    next.focus();
    draft.update();
  }
  function apply(state, value) {
    const detail = state.existing || {
      id: crypto.randomUUID(),
      kind: state.kind,
    };
    detail.value = value;
    if (state.kind === "procedure") {
      for (const key of ["title", "checklistNote"]) {
        const text = state[key].trim();
        if (text) detail[key] = text;
        else delete detail[key];
      }
    }
    if (state.kind === "document") {
      const name = state.name.trim();
      if (name) detail.name = name;
      else delete detail.name;
    }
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
    const isInstruction = (detail) =>
      detail.kind === "instructions" || detail.kind === "procedure";
    const steps = group(
      "Instructions",
      "book",
      !op.details.some(isInstruction),
    );
    const details = group("Details", "link", op.details.every(isInstruction));
    for (const detail of op.details) {
      if (inlineSteps && detail.kind === "procedure") continue;
      const group = isInstruction(detail) ? steps : details;
      group.body.append(
        state?.existing === detail ? editor(state, focus) : savedRow(detail),
      );
    }
    if (state && !state.existing) {
      const group = state.kind === "procedure" ? steps : details;
      group.body.append(editor(state, focus));
    }
    if (op.details.length < MAX_DETAILS) {
      if (
        !inlineSteps &&
        !op.details.some((entry) => entry.kind === "procedure") &&
        state?.kind !== "procedure"
      )
        steps.body.append(instructions);
      details.body.append(next);
    }
    details.body.append(setupActions);
    instructions.disabled = next.disabled = !!state?.uploading;
    list.replaceChildren(
      ...(steps.body.childElementCount ? [steps.row] : []),
      details.row,
    );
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
    const row = node("div", "", "mfg-saved-detail");
    row.dataset.kind = detail.kind;
    const label = labels.get(detail.kind);
    const value = node("div", "", "mfg-saved-value");
    if (detailIcons[detail.kind]) {
      const symbol = node("span", "", "mfg-detail-symbol");
      symbol.title = label;
      symbol.setAttribute("role", "img");
      symbol.setAttribute("aria-label", label + " detail");
      symbol.append(icon(detailIcons[detail.kind]));
      row.append(symbol);
    }
    if (detail.kind === "instructions") {
      const template = draft.templates.find((row) => row.id === detail.value);
      if (template)
        value.append(
          node("strong", template.name),
          node("div", template.text, "mfg-note-text"),
        );
      if (detail.photoIds?.length) {
        const photos = node("div", "", "mfg-setup-photos");
        for (const [index, id] of detail.photoIds.entries())
          photos.append(photoLink(id, "Setup photo " + (index + 1)));
        value.append(photos);
      }
    } else if (detail.kind === "procedure") {
      if (detail.title) value.append(node("strong", detail.title));
      if (detail.checklistNote) value.append(node("div", detail.checklistNote));
      if (detail.value)
        value.append(node("div", detail.value, "mfg-note-text"));
    } else if (detail.kind === "photo") {
      value.append(
        photoLink(
          detail.value,
          op.title ? op.title + " operation photo" : "Operation photo",
        ),
      );
    } else if (detail.kind === "document") {
      const link = node("a", detail.name || detail.value, "mfg-note-text");
      link.href = detail.value;
      link.title = detail.value;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      value.append(link);
    } else value.append(node("span", detail.value, "mfg-note-text"));
    const editEntry = entryAction("Edit " + label.toLowerCase(), "edit", () =>
      start(detail),
    );
    const remove = entryAction(
      "Remove " + label.toLowerCase(),
      "remove",
      () => {
        op.details = op.details.filter((entry) => entry !== detail);
        draft.save();
        render();
        onDetailsChange();
      },
    );
    remove.classList.add("mfg-detail-remove");
    editEntry.disabled = remove.disabled = !!entryDrafts.get(op.id)?.uploading;
    row.append(value, editEntry, remove);
    return row;
  }
  function editor(state, focus) {
    const form = edit(node("form", "", "mfg-entry"));
    activeForm = form;
    if (state.existing) {
      if (state.kind !== "procedure")
        form.append(node("span", labels.get(state.kind), "mfg-detail-label"));
    } else if (state.kind !== "procedure") {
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
      form.append(menu);
    }
    const fields = node("div", "", "mfg-entry-content");
    const message = node("span", "", "mfg-entry-message");
    message.setAttribute("role", "status");
    if (state.kind === "photo") {
      const file = node("input");
      file.type = "file";
      file.accept = photoTypes;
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
      const label =
        state.kind === "procedure"
          ? "Manufacturing instructions"
          : labels.get(state.kind);
      const control = field(
        label,
        state.value,
        null,
        state.kind === "note" || state.kind === "procedure"
          ? {
              kind: "textarea",
              max: state.kind === "note" ? 2000 : 4000,
              required: state.kind === "note",
            }
          : state.kind === "document"
            ? { kind: "url", max: 2048, required: true }
            : { required: true },
      );
      control.placeholder = label;
      control.addEventListener("input", () => {
        state.value = control.value;
      });
      if (state.kind === "procedure") {
        for (const [key, label, max] of [
          ["title", "Step title", 120],
          ["checklistNote", "Checklist Note", 50],
        ]) {
          const input = field(label, state[key], null, { max });
          input.placeholder = label;
          input.oninput = () => {
            state[key] = input.value;
          };
          fields.append(input);
        }
        control.placeholder = "Detailed Note";
      }
      fields.append(control);
      if (state.kind === "document") {
        control.placeholder = "https://";
        const name = field("Document name", state.name, null, { max: 120 });
        name.placeholder = "Document name (optional)";
        name.addEventListener("input", () => {
          state.name = name.value;
        });
        fields.append(name);
      }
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
    form.addEventListener("keydown", (event) => {
      if (event.isComposing || state.uploading) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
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
      if (!value && !(state.kind === "procedure" && state.title.trim())) {
        message.textContent =
          state.kind === "photo"
            ? "Choose a photo."
            : state.kind === "procedure"
              ? "Enter a step title or a detailed note."
              : "Enter a value.";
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
