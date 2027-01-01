// Labels for built-in choices. Stored identifiers and owner-written values
// keep their spelling, including case-sensitive units and part numbers.
const labels = Object.freeze({
  part: "Part",
  tool: "Tool",
  material: "Material",
  document: "Document",
  code: "Software",
  assembly: "Subassembly",
  text: "Text",
  number: "Number",
  choice: "Choice",
  boolean: "Yes / No",
  not_started: "Not started",
  in_progress: "In progress",
  ordered: "Ordered",
  complete: "Complete",
  datasheet: "Datasheet",
  pinout: "Pinout",
  photo: "Photo",
  cad: "CAD",
  manual: "Manual",
  other: "Other",
});
export const systemLabel = (value) =>
  Object.hasOwn(labels, value) ? labels[value] : value;
const partType = (kind) => (kind === "part" ? "Component" : systemLabel(kind));
export const itemTypeLabel = (item) =>
  item.fields?.variant?.original || item.variant?.original
    ? "Modification"
    : partType(
        item.is_assembly ? "assembly" : item.is_tool ? "tool" : item.kind,
      );

export const itemTypeChoices = ["part", "tool", "document", "code"].map(
  (value) => ({ value, label: partType(value) }),
);
