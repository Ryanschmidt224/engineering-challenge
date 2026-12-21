import { featureVisibility } from "./feature-visibility.js";
import { node, field, checkbox } from "./workshop-ui.js";
import { projectLibraryChoice } from "./project-library-choice.js";
import { revisionLetter } from "./project-presentation.js";

// Variants are full items. Cancelling this form or selecting an existing item
// never changes the placement on the part page.
export function variantEditor(ctx, item, action, save, cancel) {
  const variant = item.fields.variant || {};
  const modify = action === "modify",
    add = action === "add";
  const form = node("form", "", "ui-editor-fields part-variant-editor");
  form.dataset.unsavedPageEdit = "";
  const title = modify
    ? "Create modification"
    : add
      ? "Add configuration"
      : variant.familyId
        ? "Edit configuration"
        : variant.original
          ? "Edit modification"
          : "Edit specifications";
  const group = node("fieldset", "", "ui-editor-group");
  group.append(node("legend", title));
  const data = { action };
  function text(
    label,
    key,
    maxLength,
    initial = "",
    required = false,
    placeholder = "",
  ) {
    data[key] = initial;
    const row = field(label, initial, (value) => (data[key] = value.trim()), {
      required,
      placeholder,
    });
    const input = row.querySelector("input");
    input.maxLength = maxLength;
    group.append(row);
    return input;
  }
  if (modify) {
    group.append(
      node(
        "p",
        "Each new part uses one " +
          item.part_number +
          " Rev " +
          revisionLetter(item.revision_level) +
          ". The original stays unchanged.",
        "muted",
      ),
    );
  }
  let label, name;
  const defaultName = () =>
    ((item.short_name || item.name) + " - " + data.label).slice(0, 180);
  if (add || (!modify && variant.familyId))
    label = text(
      "Configuration",
      "label",
      80,
      add ? "" : variant.label,
      true,
      "e.g. Long",
    );
  if (add || modify) {
    name = text(
      "Part name",
      "name",
      180,
      "",
      modify,
      modify
        ? "Name of the modified part"
        : "Automatic from name and configuration",
    );
    if (add)
      label.addEventListener(
        "input",
        () =>
          (name.placeholder = data.label
            ? defaultName()
            : "Automatic from name and configuration"),
      );
    const automatic = checkbox("Auto assign part number", true, (checked) => {
      manual.parentElement.hidden = checked;
      manual.disabled = checked;
      manual.required = !checked;
    });
    group.append(automatic);
    const manual = text("Part number", "part_number", 80);
    manual.parentElement.hidden = true;
    manual.disabled = true;
    if (modify) {
      data.modifiedBy = "in_house";
      if (featureVisibility().purchasing)
        group.append(
          field(
            "Modified by",
            data.modifiedBy,
            (value) => (data.modifiedBy = value),
            {
              options: [
                { value: "in_house", label: "Made in house" },
                { value: "vendor", label: "Outside vendor" },
              ],
            },
          ),
        );
    }
  }
  text(
    "Dimensions",
    "dimensions",
    300,
    variant.dimensions,
    false,
    "e.g. Ø16 mm bore × 24 mm long",
  );
  text("Material", "material", 120, variant.material);
  text("Finish", "finish", 120, variant.finish);
  const controls = node("div", "", "part-variant-actions");
  const submit = window.BSUI.button(
    modify ? "Create part" : add ? "Add configuration" : "Save changes",
    null,
    { variant: "primary" },
  );
  submit.type = "submit";
  controls.append(window.BSUI.button("Cancel", cancel), submit);
  group.append(controls);
  form.append(group);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (group.disabled) return;
    const payload = { ...data };
    if (add || modify) {
      if (form.querySelector("input[type=checkbox]").checked)
        delete payload.part_number;
      if (!payload.name && add) payload.name = defaultName();
      const choice = await projectLibraryChoice(
        ctx.client.state.libraryItems,
        payload.name,
      );
      if (!choice || !form.isConnected) return;
      if (typeof choice === "object") {
        cancel();
        await ctx.navigate(
          choice.projectId,
          choice.itemId,
          "part",
          choice.occurrenceId,
        );
        return;
      }
      if (choice === "create") payload.confirmDuplicateName = true;
    }
    group.disabled = true;
    try {
      await save(payload);
    } finally {
      group.disabled = false;
    }
  };
  return form;
}
