import { normalizeAttentionDescription } from "./project-record-model.js";

export const attentionSections = Object.freeze({
  "summary-details": "Project details",
  details: "Part details",
  manufacturing: "Manufacturing",
  "work-instructions": "Assembly instructions",
  "engineering-file": "CAD files",
  "summary-cad-files": "CAD files",
  "part-photo-section": "Part photos",
  "summary-photos": "Project photos",
});

export function normalizeFieldAttentionTarget(value) {
  const { itemId = null, section, field, title } = value || {};
  if (
    typeof section !== "string" ||
    !Object.hasOwn(attentionSections, section) ||
    (itemId !== null &&
      (typeof itemId !== "string" || !/^[a-f0-9-]{36}$/i.test(itemId))) ||
    (section.startsWith("summary-") ? itemId !== null : itemId === null) ||
    typeof field !== "string" ||
    !/^[\w][\w.:-]{0,139}$/.test(field) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 400 ||
    title.includes("\0")
  )
    throw Error("Choose a valid field to flag.");
  return { itemId, section, field, title: title.trim() };
}

export function fieldAttentionTarget(itemId, section, field = null) {
  return ["field", itemId || "project", section, field]
    .filter((part) => part !== null)
    .join(":");
}

export function normalizeFieldAttention(value) {
  if (!Array.isArray(value) || value.length > 300)
    throw Error("Use at most 300 field attention notes per project.");
  const seen = new Set();
  return value.map((entry) => {
    const target = normalizeFieldAttentionTarget(entry);
    const id = fieldAttentionTarget(
      target.itemId,
      target.section,
      target.field,
    );
    const note = normalizeAttentionDescription(entry.note);
    if (!note || seen.has(id)) throw Error("Invalid field attention note.");
    seen.add(id);
    return { ...target, note };
  });
}
