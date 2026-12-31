import { assignmentCell } from "./assignment.js";
import { linkedOrder } from "./route-po-model.js";
import { resolveEntry } from "./workflow.js";
import { routedTo } from "./departments.js";
import { node } from "../workshop-ui.js";

export function handoff({
  job,
  op,
  state,
  panel,
  save,
  list = false,
  team = true,
}) {
  const edit = (fields) =>
    save({
      action: "editWorkOrder",
      workOrderId: job.id,
      opId: op.id,
      ...fields,
    });
  const status = node("select", "", "wo-status");
  status.setAttribute(
    "aria-label",
    list ? "Status for " + job.number : "Status",
  );
  const original = op.workStatus || "Assigned";
  for (const name of ["Assigned", "Acknowledged", "In progress", "On hold"])
    status.add(
      new Option(
        name === "In progress" ? "In process" : name,
        name,
        false,
        name === original,
      ),
    );
  status.dataset.status = original;
  status.disabled = !!(job.reviewHold || op.reviewHold);
  status.onchange = async () => {
    const workStatus = status.value;
    status.value = original;
    await edit({ workStatus });
  };
  const directory = {
    choices: () => state.team.people.filter((p) => !p.archived),
    current: (_, row) =>
      resolveEntry(state.team.people, row.assigneeId, row.assignee),
  };
  const locked =
    op.progress || linkedOrder(state.orders || [], { ...job, opId: op.id });
  const draft = { ...op };
  let assigned = routedTo(op, directory.current("", op));
  if (team && !locked) {
    assigned = assignmentCell(
      directory,
      draft,
      "people",
      () =>
        edit({
          assigneeId: draft.assigneeId || "",
          department: draft.department || "",
        }),
      { panel, steps: job.operations },
    );
    if (list) {
      const input = assigned.querySelector("input");
      input.setAttribute("aria-label", "Operator for " + job.number);
      assigned.querySelector(".mfg-read-cell")?.remove();
    }
  }
  return { status, assigned };
}
