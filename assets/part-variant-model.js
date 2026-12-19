// A variant is still a normal, numbered physical item. Only its relationship
// metadata travels in the engineering snapshot. Never embed another chain.
function field(value = "", limit = 120, name = "Configuration") {
  if (typeof value !== "string" || value.length > limit || value.includes("\0"))
    throw Error(name + " must be text up to " + limit + " characters.");
  return value.trim();
}
function identifier(value) {
  if (
    typeof value !== "string" ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)
  )
    throw Error("Invalid configuration identity.");
  return value;
}
function properties(row) {
  return {
    label: field(row.label, 80, "Configuration name"),
    material: field(row.material, 120, "Material"),
    dimensions: field(row.dimensions, 300, "Dimensions"),
    finish: field(row.finish, 120, "Finish"),
  };
}
function originalPart(row) {
  if (
    !row ||
    typeof row !== "object" ||
    !Number.isSafeInteger(row.revision_level) ||
    row.revision_level < 1
  )
    throw Error("Choose a valid original part revision.");
  const original = {
    projectId: identifier(row.projectId),
    itemId: identifier(row.itemId),
    occurrenceId: identifier(row.occurrenceId),
    revision_level: row.revision_level,
    name: field(row.name, 180),
    short_name: field(row.short_name, 30),
    part_number: field(row.part_number, 80),
    source: field(row.source),
    manufacturer: field(row.manufacturer, 180),
    mpn: field(row.mpn, 180),
    vendor: field(row.vendor, 180),
    description: field(row.description, 5000),
    ...properties(row),
  };
  if (!original.name || !original.part_number)
    throw Error("The original part needs a name and part number.");
  if (row.specs) {
    if (!Array.isArray(row.specs) || row.specs.length > 100)
      throw Error("Invalid original part specifications.");
    original.specs = row.specs.map(({ label, value, unit }) => ({
      label: field(label, 100),
      value: field(String(value ?? ""), 5000),
      unit: field(unit, 32),
    }));
  }
  return original;
}
export function normalizeVariant(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid configuration.");
  const result = properties(value);
  if (value.familyId !== undefined) {
    result.familyId = identifier(value.familyId);
    if (!result.label) throw Error("Enter a configuration name.");
  }
  if (value.original !== undefined)
    result.original = originalPart(value.original);
  if (
    !result.familyId &&
    !result.original &&
    !result.material &&
    !result.dimensions &&
    !result.finish
  )
    throw Error("Choose a configuration family or original part.");
  return result;
}
export function variantSummary(value) {
  if (!value) return "";
  const part = value.original;
  return [
    value.label,
    value.material,
    value.dimensions,
    value.finish,
    part && "From " + part.part_number + " · " + part.name,
  ]
    .filter(Boolean)
    .join(" · ");
}
