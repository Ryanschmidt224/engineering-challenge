// A department describes where an operation goes. Only explicit directory
// memberships grant a signed-in person access to unassigned work there.
const common = [
  "Mill",
  "Lathe",
  "Shipping",
  "Inspection",
  "Assembly",
  "Electrical",
];
export const departmentKey = (name) =>
  name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function departmentName(value) {
  if (
    typeof value !== "string" ||
    value.length > 80 ||
    /[,\x00-\x1f\x7f]/.test(value)
  )
    throw Object.assign(
      Error("Use up to 80 characters without commas for a department."),
      { status: 400 },
    );
  const name = value.trim().replace(/\s+/g, " ");
  const key = departmentKey(name);
  if (["all departments", "no department"].includes(key))
    throw Object.assign(Error("Choose a different department name."), {
      status: 400,
    });
  return common.find((label) => departmentKey(label) === key) || name;
}

export function departmentNames(people = [], steps = []) {
  const labels = new Map();
  for (const name of [
    ...common,
    ...people.filter((p) => !p.archived).flatMap((p) => p.departments || []),
    ...steps.map((op) => op.department),
  ]) {
    if (name && !labels.has(departmentKey(name)))
      labels.set(departmentKey(name), name);
  }
  return [...labels.values()].sort((a, b) => a.localeCompare(b));
}
export function routedTo(op, person) {
  const name = person?.name || op.assignee;
  if (!op.department) return name || "Unassigned";
  return name ? op.department + " · " + name : op.department + " queue";
}
export function queued(op) {
  return !!op.department && !op.assignee && !op.assigneeId && !op.progress;
}
export function inDepartment(person, department) {
  return (
    !!department &&
    !person?.archived &&
    !!person?.departments?.some(
      (name) => departmentKey(name) === departmentKey(department),
    )
  );
}
