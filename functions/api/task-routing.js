import {
  departmentName,
  inDepartment,
  queued,
} from "../../assets/manufacturing/departments.js";

const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};

// Department access is opt-in and read on every request. A member may
// take only a ready, unclaimed operation and cannot name another assignee.
export function availableQueue(identity, op, ready) {
  if (!ready || !queued(op)) return false;
  const person = identity.directory.people.find(
    (p) => p.id === identity.personId && !p.archived,
  );
  return !!person && (identity.admin || inDepartment(person, op.department));
}

export function changeAssignment(identity, op, command, ready) {
  if (command.action === "claim") {
    if (!availableQueue(identity, op, ready)) fail(404, "Task unavailable.");
    command = { assigneeId: identity.personId };
  } else if (!identity.admin) fail(403, "Only the owner can assign tasks.");
  if (op.progress)
    fail(
      409,
      "The assignment is locked after ordering or starting this operation.",
    );
  if (command.department !== undefined) {
    const name = departmentName(command.department);
    if (name) op.department = name;
    else delete op.department;
  }
  if (command.assigneeId !== undefined) {
    const id = command.assigneeId;
    const person = identity.directory.people.find(
      (p) => p.id === id && !p.archived,
    );
    if (id !== "" && !person) fail(400, "Choose an active assignee.");
    op.assignee = person?.name || "";
    if (person) op.assigneeId = person.id;
    else delete op.assigneeId;
  }
}
