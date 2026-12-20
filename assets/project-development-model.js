import { departmentName } from "./manufacturing/departments.js";
export const testStatuses = ["not-started", "in-progress", "complete"];
export const testStatusLabel = (status) =>
  ({
    "not-started": "Not started",
    "in-progress": "In progress",
    complete: "Complete",
  })[status] || "Not started";
const uuid = (v) =>
  typeof v === "string" &&
  /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v);
export function normalizeDevelopmentTest(value) {
  if (
    !value ||
    typeof value !== "object" ||
    (value.parentId !== null && !uuid(value.parentId))
  )
    throw Error("Choose a parent project.");
  const status = value.status ?? "not-started";
  if (!testStatuses.includes(status)) throw Error("Choose a test status.");
  const result = {
    parentId: value.parentId,
    status,
    department: departmentName(value.department ?? ""),
    assigneeId: value.assigneeId ?? "",
  };
  if (result.assigneeId && !uuid(result.assigneeId))
    throw Error("Choose a valid assignee.");
  for (const key of ["objective", "procedure", "results", "conclusion"]) {
    const text = value[key] ?? "";
    if (typeof text !== "string" || text.length > 12000 || text.includes("\0"))
      throw Error("Use up to 12,000 characters in each test field.");
    result[key] = text.trim();
  }
  return result;
}
export const developmentTest = (project) => {
  const overview =
    typeof project.overview === "string"
      ? JSON.parse(project.overview)
      : project.overview;
  return overview?.developmentTest || null;
};
