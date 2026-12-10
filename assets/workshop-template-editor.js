import {
  node,
  button,
  actions,
  panel,
  field,
  checkbox,
} from "./workshop-ui.js";
import { supplierLinksTemplate } from "./workshop-suppliers.js";

export function renderFamilyEditor(
  form,
  record,
  set,
  { categories, categoryPath, mark, repaint },
) {
  const identity = panel("Family");
  identity.append(
    field("Family name", record.name, (value) => set("name", value), {
      required: true,
    }),
    field(
      "Category",
      record.category_id || "",
      (value) => set("category_id", value || null),
      {
        options: [
          { value: "", label: "Uncategorized" },
          ...categories
            .filter((c) => !c.archived)
            .map((c) => ({ value: c.id, label: categoryPath(c.id) })),
        ],
      },
    ),
    field("Kind", record.kind, (value) => set("kind", value), {
      options: [
        { value: "part", label: "Part" },
        { value: "material", label: "Material" },
        { value: "tool", label: "Tool" },
      ],
    }),
    field(
      "Description",
      record.description,
      (value) => set("description", value),
      { type: "textarea" },
    ),
    field("Notes", record.notes, (value) => set("notes", value), {
      type: "textarea",
    }),
  );
  form.append(identity);
  const definitions = panel("Family fields", "familyFields");
  record.fields.forEach((definition, index) => {
    const row = node("fieldset", "", "field-definition");
    row.dataset.fieldId = definition.id;
    row.append(node("legend", definition.label || "New field"));
    if (definition.hidden) {
      row.append(
        node("p", "Hidden; stored values are retained.", "muted"),
        button("Restore field", () => {
          definition.hidden = 0;
          mark();
          repaint();
        }),
      );
      definitions.append(row);
      return;
    }
    const update = (key, value) => {
      definition[key] = value;
      mark();
    };
    row.append(
      field(
        "Field label",
        definition.label,
        (value) => update("label", value),
        { required: true },
      ),
      field("Unit", definition.unit, (value) => update("unit", value)),
      field(
        "Type",
        definition.type,
        (value) => {
          update("type", value);
          if (value !== "number") definition.numeric_only = 0;
          repaint();
        },
        {
          options: [
            { value: "text", label: "Text" },
            { value: "number", label: "Number or text" },
            { value: "choice", label: "Choice" },
            { value: "boolean", label: "Yes / No" },
          ],
        },
      ),
    );
    if (definition.type === "number")
      row.append(
        checkbox(
          "Numbers only (calculations or numeric filters)",
          !!definition.numeric_only,
          (value) => update("numeric_only", value ? 1 : 0),
        ),
      );
    if (definition.type === "choice")
      row.append(
        field(
          "Choices, one per line",
          definition.choices.join("\n"),
          (value) =>
            update(
              "choices",
              value
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          { type: "textarea" },
        ),
      );
    row.append(
      checkbox(
        "Usually filled in for a project",
        definition.filled_on_use,
        (value) => update("filled_on_use", value ? 1 : 0),
      ),
    );
    const move = (offset) => {
      const next = index + offset;
      if (next < 0 || next >= record.fields.length) return;
      [record.fields[index], record.fields[next]] = [
        record.fields[next],
        record.fields[index],
      ];
      mark();
      repaint();
    };
    row.append(
      actions(
        button("Move up", () => move(-1), "button--quiet"),
        button("Move down", () => move(1), "button--quiet"),
        button(
          "Hide field",
          () => {
            definition.hidden = 1;
            mark();
            repaint();
          },
          "button--quiet",
        ),
      ),
    );
    definitions.append(row);
  });
  definitions.append(
    button("Add field", () => {
      record.fields.push({
        id: crypto.randomUUID(),
        label: "New field",
        unit: "",
        type: "text",
        choices: [],
        hidden: 0,
        filled_on_use: 0,
      });
      mark();
      repaint();
    }),
  );
  form.append(definitions, supplierLinksTemplate());
}
