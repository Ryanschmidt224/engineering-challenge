import { accountSession } from "./accounts.js";
import { canEdit } from "../../assets/department-access.js";
import { privateJson } from "./http.js";

export function departmentDenied() {
  return privateJson(
    {
      error: "This record is view-only for your departments.",
      code: "DEPARTMENT_REQUIRED",
    },
    403,
  );
}

// The workspace owner scopes the data. The signed-in employee scopes the
// actions. Neither a selected profile nor a department in the request is proof.
export async function businessAccess(request, env) {
  const session = await accountSession(request, env);
  if (!session) return null;
  const { user, team } = session,
    admin = user.role === "admin";
  if (!admin && !team) return null;
  return {
    ownerId: team?.ownerId ?? user.id,
    personId: team?.personId ?? null,
    userId: user.id,
    admin,
    directory: team?.directory ?? null,
    departments: user.departments ?? [],
    user,
    can: (...areas) => canEdit(user, ...areas),
  };
}
