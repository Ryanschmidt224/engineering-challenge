import { directoryColumns } from "./directory-columns.js";

export const projectFields = [
  ["project_number", "Project number", "number_asc", "number_desc"],
  ["name", "Project", "name_asc", "name_desc"],
  ["owner_name", "Owner", "owner_asc", "owner_desc"],
  ["category", "Category", "category_asc", "category_desc"],
  ["prefix", "Part prefix", "prefix_asc", "prefix_desc"],
  ["description", "Description", "description_asc", "description_desc"],
  ["modified_at", "Date modified", "modified_asc", "modified_desc"],
  ["created_at", "Date created", "oldest", "newest"],
  ["size_bytes", "Size", "size_asc", "size_desc"],
  ["part_qty", "Part qty", "qty_asc", "qty_desc"],
  ["unique_parts", "Unique parts", "unique_asc", "unique_desc"],
];
const identity = ["project_number", "name"];
const defaults = [
  ...identity,
  "category",
  "modified_at",
  "created_at",
  "size_bytes",
  "part_qty",
];
const widths = {
  project_number: 160,
  name: 290,
  category: 176,
  owner_name: 160,
  prefix: 120,
  description: 262,
  modified_at: 150,
  created_at: 150,
  size_bytes: 92,
  part_qty: 105,
  unique_parts: 146,
};
const compact = {
  project_number: 149,
  name: 174,
  category: 132,
  owner_name: 130,
  modified_at: 136,
  created_at: 124,
  size_bytes: 69,
  part_qty: 91,
  unique_parts: 135,
};

function cellWidth(cell, key, pen) {
  const label = cell.querySelector(".project-catalog-link");
  if (!label) return pen.measureText(cell.textContent).width + 25;
  const caption = cell.querySelector(".muted");
  const title = pen.measureText(label.textContent).width;
  const owner = caption ? pen.measureText(caption.textContent).width : 0;
  return (
    30 +
    (cell.closest('[data-view="list"]') && owner
      ? title + owner + 8
      : Math.max(title, owner))
  );
}

export function projectColumns(options) {
  return directoryColumns({
    ...options,
    definitions: projectFields,
    defaults,
    identity,
    availableField: (key) => options.team || key !== "owner_name",
    caption: "owner_name",
    panelId: "project-columns-panel",
    metrics: { widths, compact, cellWidth },
    minWidth: (key, visible) =>
      key === "name" || (key === "project_number" && !visible.has("name"))
        ? 115
        : 68,
  });
}
