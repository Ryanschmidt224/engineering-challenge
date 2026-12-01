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
  refresh,
  { custom, onChange },
) {
  const root = node("div", "", "mfg-details");
  const change = (key, value) => {
    op[key] = value;
    draft.save();
    onChange(key);
  };
  if (custom)
    root.append(
      edit(
        labeled(
          "Operation name",
          field("Operation name", op.title, (text) => change("title", text), {
            max: 80,
          }),
        ),
      ),
    );
  if (op.source === "outside")
    root.append(
      edit(
        labeled(
          "Vendor name",
          field("Vendor name", op.vendor, (text) => change("vendor", text)),
        ),
      ),
    );
  for (const detail of op.details) {
    const row = node("div", "", "mfg-detail"),
      label = node("span", labels.get(detail.kind), "mfg-detail-label"),
      content = node("div", "", "mfg-detail-content");
    const update = (value) => {
      detail.value = value;
      draft.save();
      content.querySelector(".mfg-detail-read").textContent = value;
    };
    if (detail.kind === "instructions") {
      const template = draft.templates.find(
        (template) => template.id === detail.value,
      );
      if (template)
        content.append(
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
      content.append(link);
    } else {
      const control = field(
        labels.get(detail.kind),
        detail.value,
        update,
        detail.kind === "note" ? { kind: "textarea", max: 2000 } : {},
      );
      content.append(control, node("div", detail.value, "mfg-detail-read"));
    }
    const remove = action("Remove", () => {
      op.details = op.details.filter((entry) => entry.id !== detail.id);
      draft.save();
      refresh();
    });
    remove.setAttribute(
      "aria-label",
      "Remove " + labels.get(detail.kind).toLowerCase(),
    );
    row.append(label, content, remove);
    root.append(row);
  }
  const addTo = (kind, value) => {
    op.details.push({ id: crypto.randomUUID(), kind, value });
  };
  const add = select(
    "Add to operation",
    [["", "Choose…"], ...types],
    "",
    (kind) => {
      if (!kind) return;
      picker.replaceChildren();
      add.value = "";
      if (kind === "instructions") {
        picker.append(
          templatePicker(draft, (id) => {
            addTo(kind, id);
            draft.save();
            refresh();
          }),
        );
      } else if (kind === "photo") {
        const photo = node("input");
        photo.type = "file";
        photo.accept =
          "image/jpeg,image/png,image/gif,image/webp,image/avif,image/heic,image/heif";
        photo.setAttribute("aria-label", "Operation photo");
        const message = node("span", "", "mfg-error");
        message.setAttribute("role", "status");
        photo.addEventListener("change", async () => {
          const file = photo.files[0];
          if (!file) return;
          if (!supportedManufacturingPhoto(file.type)) {
            message.textContent = "Choose a supported image file.";
            return;
          }
          photo.disabled = true;
          await draft.attachPhoto(file, (id) => addTo(kind, id));
          if (!draft.error) refresh();
        });
        picker.append(labeled("Photo", photo), message);
        photo.focus();
      } else {
        addTo(kind, "");
        draft.save();
        refresh(labels.get(kind));
      }
    },
  );
  const picker = edit(node("div", "", "mfg-inline"));
  if (op.details.length < MAX_DETAILS)
    root.append(edit(labeled("Add", add)), picker);
  return root;
}
function templatePicker(draft, attach) {
  const root = node("div", "", "mfg-template-form");
  const options = draft.templates.map((template) => [
    template.id,
    template.name,
  ]);
  const picker = select(
    "Instruction template",
    [["", "Choose a template"], ...options, ["new", "New template…"]],
    options.length ? "" : "new",
    render,
  );
  const body = node("div", "", "mfg-template-fields");
  function render(value) {
    body.replaceChildren();
    if (value === "new") {
      const form = node("form", "", "mfg-template-fields");
      const name = field("Template name", "", null, {
        max: 120,
        required: true,
      });
      const text = field("Instructions", "", null, {
        kind: "textarea",
        max: 4000,
        required: true,
      });
      const save = action("Create and attach");
      save.type = "submit";
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!name.value.trim() || !text.value.trim()) return;
        const template = {
          id: crypto.randomUUID(),
          name: name.value.trim(),
          text: text.value.trim(),
        };
        draft.addTemplate(template);
        attach(template.id);
      });
      form.append(
        labeled("Template name", name),
        labeled("Instructions", text),
        save,
      );
      body.append(form);
    } else if (value)
      body.append(action("Attach template", () => attach(value)));
  }
  root.append(labeled("Manufacturing instructions", picker), body);
  render(picker.value);
  return root;
}
