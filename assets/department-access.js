import { departmentKey } from "./manufacturing/departments.js";

// These are areas of responsibility, not login roles. A custom routing
// department still works for its own queue without conferring wider access.
export const businessDepartments = [
  "Sales",
  "Engineering",
  "Manufacturing",
  "Machining",
  "Assembly",
  "Purchasing",
  "Accounting",
  "Shipping",
  "Management",
];
const production = ["manufacturing", "machining", "mill", "lathe", "assembly"];

export function canEdit(user, ...areas) {
  if (user?.role === "admin") return true;
  if (!user?.teamMember || !Array.isArray(user.departments)) return false;
  const names = user.departments.map(departmentKey);
  return areas.some((area) => {
    const key = departmentKey(area);
    if (key === "management") return false;
    if (names.includes(key)) return true;
    if (key === "manufacturing")
      return names.some((name) => production.includes(name));
    if (key === "machining")
      return names.some((name) =>
        ["mill", "lathe", "manufacturing"].includes(name),
      );
    return key === "assembly" && names.includes("manufacturing");
  });
}

export function canOperate(user, op, assembly = false) {
  if (user?.role === "admin") return true;
  if (!user?.teamMember) return false;
  // An explicit queue such as Mill takes precedence over general shop work.
  // Being named on a step is not, by itself, a departmental grant.
  const key = departmentKey(op?.department || "");
  if (!key) return canEdit(user, assembly ? "Assembly" : "Machining");
  return (
    user.departments?.some((name) => {
      const grant = departmentKey(name);
      return (
        grant === key ||
        (production.includes(key) &&
          (grant === "manufacturing" ||
            (grant === "machining" && ["lathe", "mill"].includes(key))))
      );
    }) ?? false
  );
}
