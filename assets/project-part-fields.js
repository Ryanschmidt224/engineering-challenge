import { featureVisibility } from "./feature-visibility.js";
import {
  itemSupply,
  hasManufacturerFields,
  partSourceChoice,
  partSourceChoices,
} from "./project-sourcing.js";
import { itemTypeChoices } from "./system-labels.js";
import { field, node } from "./workshop-ui.js";
import {
  engineeringFields,
  normalizeCustomItem,
  genericPartNameLimit,
} from "./project-item-model.js";
import {
  customFields,
  purchaseFields,
  fieldHelp,
  statusChoices,
} from "./project-item-fields.js";
import { identityNameLink } from "./project-identity-link.js";
import { attentionCheckbox } from "./attention-ui.js";
export const detailsFor = (item) =>
  normalizeCustomItem({
    name: item.name,
    short_name: item.short_name,
    part_number: item.part_number,
    kind: item.kind,
    source: item.source,
    is_tool: !!item.is_tool,
    is_assembly: !!item.is_assembly,
    fields: engineeringFields(item.fields),
  });
function editorGroup(title, ...rows) {
  const group = node("fieldset", "", "ui-editor-group");
  group.append(node("legend", title), ...rows);
  return group;
}
function containerField(details) {
  const row = field(
    "Part Name (Generic)",
    details.short_name,
    (value) => {
      details.short_name = value;
    },
    { placeholder: "e.g. Power supply" },
  );
  row.querySelector("input").maxLength = genericPartNameLimit;
  fieldHelp(
    row,
    "Part Name (Generic)",
    "Use a category-style name, such as Power supply or Motor mounting plate. Use up to " +
      genericPartNameLimit +
      " characters. The specific name identifies a particular model or version.",
  );
  return row;
}
export function placementFields(build, item) {
  const display = editorGroup("Display options");
  const attentionNote = field(
    "Attention note",
    build.attention_note,
    (value) => (build.attention_note = value),
    { type: "textarea" },
  );
  attentionNote.hidden = !build.attention;
  const quantity = field(
      "Quantity",
      build.quantity,
      (value) => (build.quantity = value),
      { type: "number" },
    ),
    unit = field("Unit", build.unit, (value) => (build.unit = value));
  display.append(
    quantity,
    unit,
    field(
      "Status",
      build.build_status,
      (value) => (build.build_status = value),
      { options: statusChoices },
    ),
    attentionCheckbox(build.attention, (value) => {
      build.attention = value;
      attentionNote.hidden = !value;
    }),
    attentionNote,
  );
  const update = () => {
    if (item.kind === "code") {
      quantity.remove();
      unit.remove();
    } else if (!quantity.parentElement) {
      display.querySelector("legend").after(quantity, unit);
    }
  };
  update();
  return { display, update, quantity, unit };
}

// Keep the new-part, edit-part and Parts placement forms in sync.
export function definitionFields(
  details,
  {
    parent,
    selection,
    numbering,
    copyFrom,
    importRow,
    fromWorkshop,
    placementControls,
    lockType = false,
  } = {},
) {
  const container = editorGroup("Part identity"),
    part = editorGroup("Part details");
  if (parent) container.append(parent);
  details.fields.specs ||= [];
  const identityFields = copyFrom
      ? node("fieldset", "", "project-duplicate-definition")
      : container,
    detailFields = copyFrom
      ? node("fieldset", "", "project-duplicate-definition")
      : part;
  if (copyFrom) {
    container.append(identityFields);
    part.append(detailFields);
  }
  const manufacturerRows = [];
  const currentSource = partSourceChoice(
    details.fields,
    itemSupply(details, selection),
  );
  const source = field(
    "Part source",
    currentSource,
    (value) => {
      details.fields.supply = value === "made" ? "made" : "purchased";
      if (value === "made") delete details.fields.purchase_type;
      else details.fields.purchase_type = value;
      updateSource();
    },
    {
      options: partSourceChoices(currentSource, featureVisibility().purchasing),
    },
  );
  source
    .querySelector('option[value="purchased"]')
    ?.setAttribute("disabled", "");
  const purchase = editorGroup(
    featureVisibility().purchasing ? "Purchasing" : "Cost",
    purchaseFields(details.fields),
  );
  const updateSource = (reuseNumber = false) => {
    placementControls?.update();
    const physical = details.kind === "part" && !details.is_assembly;
    source.hidden = !physical;
    if (fromWorkshop) fromWorkshop.hidden = !physical;
    purchase.hidden =
      reuseNumber ||
      !physical ||
      itemSupply(details, selection) !== "purchased";
    purchase.disabled = purchase.hidden;
    for (const row of manufacturerRows) {
      row.hidden = !hasManufacturerFields(details, selection);
      row.querySelector("input").disabled = row.hidden;
    }
  };
  if (!details.is_assembly) {
    const type = field(
      "Item type",
      details.is_tool ? "tool" : details.kind,
      (value) => {
        details.kind = value === "tool" ? "part" : value;
        details.is_tool = value === "tool";
        updateSource();
      },
      {
        options: itemTypeChoices,
      },
    );
    type.querySelector("select").disabled = lockType || !!copyFrom;
    identityFields.append(type, source);
  }
  if (importRow) identityFields.append(importRow);
  const generic = containerField(details);
  identityFields.append(
    generic,
    field(
      "Purpose (optional)",
      details.fields.purpose || "",
      (value) => {
        details.fields.purpose = value;
      },
      {
        type: "textarea",
        placeholder: "What does this item need to accomplish?",
      },
    ),
  );
  if (!numbering) {
    const numberRow = field(
      "Part number",
      details.part_number,
      (value) => (details.part_number = value),
      { required: true },
    );
    numberRow.querySelector("input").maxLength = 80;
    fieldHelp(
      numberRow,
      "Part number",
      "Changing this number updates every placement of the part. Photos and records stay connected. History reserves the old number for this part. Dropbox and SolidWorks files keep their names.",
    );
    container.append(numberRow);
  } else container.append(numbering.root);
  const specific = field(
      "Part Name (Specific)",
      details.name,
      (value) => (details.name = value),
      { required: true },
    ),
    description = field(
      "Description",
      details.fields.description || "",
      (value) => (details.fields.description = value),
      { type: "textarea" },
    );
  detailFields.append(
    identityNameLink(
      details,
      generic.querySelector("input"),
      specific.querySelector("input"),
      { creating: !!numbering && !copyFrom, rows: [specific, description] },
    ),
    specific,
    description,
  );
  for (const [key, title] of [
    ["manufacturer", "Manufacturer"],
    ["mpn", "Mfg part number"],
  ]) {
    const row = field(
      title,
      details.fields[key] || "",
      (value) => (details.fields[key] = value),
    );
    manufacturerRows.push(row);
    detailFields.append(row);
  }
  detailFields.append(customFields(details.fields.specs));

  updateSource();
  return {
    container,
    part,
    purchase,
    identityFields,
    detailFields,
    updateSource,
  };
}
