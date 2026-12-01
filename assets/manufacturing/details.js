import { node } from "../workshop-ui.js";
import { action, edit, field, labeled } from "./controls.js";

const labels = new Map([
  ["fixture", "Fixture"],
  ["tool", "Tool"],
  ["instructions", "Manufacturing instructions"],
  ["note", "Note"],
  ["photo", "Photo"],
]);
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
  return root;
}
