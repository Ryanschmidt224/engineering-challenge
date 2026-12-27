export const projectNumber = (project) =>
  Number.isSafeInteger(project?.project_number) &&
  project.project_number >= 1001
    ? "P" + project.project_number
    : "";
export const projectLabel = (project) =>
  [projectNumber(project), project?.name || ""].filter(Boolean).join(" — ");
export const projectNameKey = (name) =>
  String(name || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
export const itemNameKey = (name) =>
  String(name || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();

// A catalog-only entry lacks a part ID until first use. Preserve that key
// when it becomes a numbered part, without combining separate numbered parts
// that happen to have the same manufacturer or catalog reference.
export function organizationKey(item) {
  if (item.workspaceId) return "workspace:" + item.workspaceId;
  if (item.partId) return item.partId;
  if (item.productId) return "catalog:" + item.productId;
  if (item.projectId && item.itemId) return item.projectId + "/" + item.itemId;
  return "";
}

export const asAssembly = (item) =>
  item.effectiveAssembly ?? (item.is_assembly || !!item.components?.length);
