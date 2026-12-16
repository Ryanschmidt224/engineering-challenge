import { node } from "./workshop-ui.js";
import { lineTitle } from "./purchase-dialog.js";
import { partLabel } from "./project-presentation.js";
import { isNewTask, isOrder } from "./task-client.js";

const { button } = window.BSUI;
export const partName = (task) =>
  partLabel({ part_number: task.partNumber, name: task.partName }) ||
  "Unnamed part";
export const projectName = (task) =>
  [task.projectNumber, task.projectName].filter(Boolean).join(" - ") ||
  "Unnamed project";

function workLink(task, text) {
  const link = node("a", text);
  if (isOrder(task)) {
    link.href =
      "/inventory.html?" +
      new URLSearchParams({
        order: task.opId,
        ...(task.vendorUpdate && { portal: "1" }),
      }) +
      "#orders";
    return link;
  }
  const query = new URLSearchParams({
    project: task.projectId,
    item: task.itemId,
  });
  if (task.occurrenceId) query.set("occurrence", task.occurrenceId);
  link.href = "/project.html?" + query;
  return link;
}

function orderItems(task) {
  const items = task.lines.map((line) => {
    const description = lineTitle(line);
    const amount = line.received
      ? line.received + " of " + line.quantity + " " + line.unit + " received"
      : line.quantity + " " + line.unit;
    return node("span", [description, amount].filter(Boolean).join(" · "));
  });
  if (items.length === 1) return items[0];
  const rows = node("details", "", "tasks-items");
  rows.append(node("summary", task.quantity), ...items);
  return rows;
}

function stepDetail(task) {
  if (isOrder(task)) {
    if (!task.expectedDate || task.bucket === "completed") return "";
    const date = new Date(task.expectedDate + "T12:00:00");
    return Number.isFinite(date.getTime())
      ? "Expected " +
          date.toLocaleDateString(undefined, { dateStyle: "medium" })
      : "";
  }
  if (task.bucket === "upcoming") {
    return task.waitingFor
      ? "Waiting for " + task.waitingFor
      : "Waiting for earlier work";
  }
  if (task.bucket === "completed" || task.blocked) return "";
  if (task.action === "order") return "Track delivery after ordering.";
  if (task.action === "receive")
    return "Record delivery before completing this step.";
  return task.next ? "Next · " + task.next : "Final step";
}

const when = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const past = {
  ordered: "Ordered",
  received: "Received",
  completed: "Completed",
};
function progress(task) {
  const status = node("div", "", "tasks-status");
  const label =
    task.blocked && task.bucket === "ready" ? "Needs attention" : task.label;
  status.append(node("strong", label));
  const detail = stepDetail(task);
  if (detail) status.append(node("span", detail));
  if (task.vendorUpdate) status.append(node("span", task.vendorUpdate));
  const events =
    isOrder(task) && task.completedAt
      ? [{ at: task.completedAt }]
      : task.events || [];
  for (const event of events) {
    const time = new Date(event.at);
    if (!Number.isFinite(time.getTime())) continue;
    const stamp = node(
      "time",
      [past[event.stage], when.format(time), event.by]
        .filter(Boolean)
        .join(" · "),
    );
    stamp.dateTime = time.toISOString();
    status.append(stamp);
  }
  return status;
}

function taskRow(data, task, update) {
  const row = node("li", "", "tasks-row");
  row.dataset.taskId = task.opId;
  const part = node("div", "", "tasks-part");
  const purchase = isOrder(task);
  const subject = purchase ? task.partNumber : partName(task);
  part.append(
    data.admin ? workLink(task, subject) : node("strong", subject),
    node("span", purchase ? task.vendor : projectName(task)),
  );
  if (purchase && task.reference)
    part.append(node("span", "Ref. " + task.reference));

  const operation = node("div", "", "tasks-operation");
  const title = node("strong", task.title);
  if (isNewTask(data, task)) {
    title.prepend(node("span", "New", "tasks-new"));
  }
  operation.append(title);
  if (purchase) operation.append(orderItems(task));
  else {
    const source =
      task.source === "outside" ? task.vendor || "Outside vendor" : "In-house";
    operation.append(
      node(
        "span",
        ["Step " + task.position, task.quantity, source]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  row.append(part, operation);
  if (data.admin) {
    const person = node("div", "", "tasks-person");
    if (task.assignee) person.append(node("span", "Assigned to "));
    person.append(task.assignee || "Unassigned");
    if (task.assignee && !task.assigneeId) person.append(" (unlinked)");
    row.append(person);
  }
  row.append(progress(task));
  const actions = node("div", "", "tasks-actions");
  if (task.blocked) {
    actions.append(node("span", task.blocked));
    if (data.admin)
      actions.append(
        workLink(task, purchase ? "Review order" : "Edit assignment"),
      );
  } else if (task.action && task.actionLabel) {
    actions.append(
      button(
        task.actionLabel,
        (event) => {
          // Ignore the second click if a fast response already replaced this row.
          if (event.detail < 2) update(task);
        },
        { variant: "primary" },
      ),
    );
  }
  if (data.admin && task.undoLabel) {
    actions.append(
      button(task.undoLabel, () => update(task, true), { variant: "quiet" }),
    );
  }
  row.append(actions);
  return row;
}

export function taskList(data, visible, title, update) {
  const list = node(
    "div",
    "",
    data.admin ? "tasks-list" : "tasks-list tasks-list--member",
  );
  const header = node("div", "", "tasks-row tasks-labels");
  const labels = visible.some(isOrder)
    ? [visible.every(isOrder) ? "Order / vendor" : "Part / order", "Task"]
    : ["Part / project", "Operation"];
  if (data.admin) labels.push("Assigned to");
  labels.push("Status", "Action");
  if (
    !visible.some(
      (task) => task.blocked || task.action || (data.admin && task.undoLabel),
    )
  ) {
    list.classList.add("tasks-list--readonly");
  }
  for (const label of labels) header.append(node("span", label));
  const rows = node("ul");
  rows.setAttribute("aria-label", title + " tasks");
  for (const task of visible) rows.append(taskRow(data, task, update));
  list.append(header, rows);
  return list;
}
