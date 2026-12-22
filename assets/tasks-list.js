import { reviewLink } from "./manufacturing/job-design.js";
import { editAssignment } from "./task-routing.js";
import { checkbox, node } from "./workshop-ui.js";
import { lineTitle } from "./purchase-dialog.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { isNewTask, isOrder } from "./task-client.js";
import { featureVisibility } from "./feature-visibility.js";
import { setupInstructions } from "./manufacturing/setup-instructions.js";
import { manufacturingHref } from "./part-links.js";

const { button } = window.BSUI;
export const partName = (task) =>
  partLabel({ part_number: task.partNumber, name: task.partName }) ||
  "Unnamed part";
export const projectName = (task) =>
  [task.projectNumber, task.projectName].filter(Boolean).join(" - ") ||
  "Unnamed project";

export function purchasingNotice(admin) {
  if (!admin)
    return node("span", "Ask the owner to show purchasing to continue.");
  const settings = node("a", "Show purchasing in Website Settings");
  settings.href = "/website-settings.html#inventory-purchasing";
  return settings;
}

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
  if (task.source === "release-check") {
    link.href =
      "/inventory.html?make=" +
      encodeURIComponent(task.stockId) +
      "#manufacturing";
    return link;
  }
  if (task.source === "development-test") {
    link.href =
      "/project.html?" +
      new URLSearchParams({ project: task.projectId, view: "development" });
    return link;
  }
  link.href = manufacturingHref(task);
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
  if (task.source === "development-test" || task.source === "release-check")
    return "";
  if (task.bucket === "upcoming") {
    return task.waitingFor
      ? "Waiting for " + task.waitingFor
      : "Waiting for earlier work";
  }
  if (task.bucket === "completed" || task.blocked) return "";
  if (task.batchId && task.location) {
    return [
      task.location,
      task.destination !== task.location && task.destination,
    ]
      .filter(Boolean)
      .join(" → ");
  }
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
  if (task.paperwork)
    status.append(node("span", "Paperwork · " + task.paperwork));
  if (task.batchId && task.bucket === "ready" && task.next)
    status.append(node("span", "Next · " + task.next));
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

function draftAction(data, task, operation, update) {
  const choices = data.tasks.filter(
    (other) =>
      other.action === "draftBatches" &&
      !other.blocked &&
      other.batchId !== task.batchId &&
      other.assigneeId === task.assigneeId &&
      other.projectId === task.projectId &&
      other.vendorId === task.vendorId,
  );
  const selected = new Set([task.batchId]);
  const create = button(
    task.actionLabel,
    (event) => {
      if (event.detail < 2) update({ ...task, batchIds: [...selected] });
    },
    { variant: "primary" },
  );
  if (!choices.length) return create;

  const group = node("details", "", "tasks-items tasks-batches");
  const title = "Include other batches (" + choices.length + ")";
  const summary = node("summary", title);
  group.append(summary);
  // A buyer can have many rows for one vendor. Only build the checklist
  // when opened, and keep checked batches visible in the button count.
  group.ontoggle = () => {
    if (!group.open || group.childElementCount > 1) return;
    if (choices.length > 39)
      group.append(node("span", "Choose up to 39 more."));
    for (const other of choices) {
      const label = [
        partName(other),
        other.lot && "Lot " + other.lot,
        other.quantity,
        other.location,
      ]
        .filter(Boolean)
        .join(" · ");
      group.append(
        checkbox(label, false, (checked) => {
          if (checked) selected.add(other.batchId);
          else selected.delete(other.batchId);
          summary.textContent =
            selected.size === 1
              ? title
              : "Additional batches (" + (selected.size - 1) + ")";
          create.textContent =
            task.actionLabel +
            (selected.size === 1 ? "" : " (" + selected.size + ")");
          if (choices.length > 39)
            for (const box of group.querySelectorAll("input"))
              box.disabled = !box.checked && selected.size >= 40;
        }),
      );
    }
  };
  operation.append(group);
  return create;
}

function productionSummary(task, expanded) {
  const summary = node("button", "", "tasks-summary");
  summary.type = "button";
  summary.setAttribute("aria-expanded", String(expanded.has(task.opId)));
  const state = task.canClaim
    ? "Claim"
    : task.label === "Upcoming"
      ? "Waiting"
      : task.label;
  summary.append(
    node("strong", task.partNumber || "—"),
    node("span", task.title),
    node("span", task.quantity),
    node("span", state, "tasks-state"),
  );
  if (task.blocked) summary.classList.add("tasks-held");
  return summary;
}

function taskRow(data, task, update, expanded, engineering) {
  const row = node("li", "", "tasks-row");
  row.dataset.taskId = task.opId;
  const body = node("div", "", "tasks-body");
  if (!engineering) {
    const line = node("div", "", "tasks-line");
    const summary = productionSummary(task, expanded);
    line.append(summary);
    body.id = "task-details-" + task.opId;
    summary.setAttribute("aria-controls", body.id);
    body.hidden = !expanded.has(task.opId);
    let operatorToggle;
    summary.onclick = () => {
      body.hidden = !body.hidden;
      if (body.hidden) expanded.delete(task.opId);
      else expanded.add(task.opId);
      summary.setAttribute("aria-expanded", String(!body.hidden));
      operatorToggle?.setAttribute("aria-expanded", String(!body.hidden));
    };
    if (task.workOrderId && task.workOrderNumber) {
      // The order link is a sibling of the disclosure, never a nested action.
      // Operators can inspect only the released details for their own step.
      const order = data.admin
        ? workLink(task, task.workOrderNumber)
        : node("button", task.workOrderNumber);
      order.className = "tasks-work-order";
      if (!data.admin) {
        operatorToggle = order;
        order.type = "button";
        order.setAttribute("aria-controls", body.id);
        order.setAttribute("aria-expanded", String(!body.hidden));
        order.onclick = summary.onclick;
      }
      line.append(order);
    }
    row.append(line);
  }
  row.append(body);
  const part = node("div", "", "tasks-part");
  const purchase = isOrder(task);
  const subject = purchase
    ? task.partNumber
    : engineering
      ? partName(task)
      : task.partNumber || "Open part";
  part.append(
    data.admin ? workLink(task, subject) : node("strong", subject),
    ...(engineering
      ? [node("span", purchase ? task.vendor : projectName(task))]
      : []),
  );
  if (
    !engineering &&
    task.workOrderId &&
    task.partName &&
    task.partName !== subject
  )
    part.append(node("span", task.partName));
  if (task.releaseLevel || task.draftLevel)
    part.append(
      node(
        "span",
        task.releaseLevel
          ? "Released Rev " + revisionLetter(task.releaseLevel)
          : "Prototype · Draft " + revisionLetter(task.draftLevel),
      ),
    );
  if (purchase && task.reference)
    part.append(node("span", "Ref. " + task.reference));

  if (task.batchId && task.lot) part.append(node("span", "Lot " + task.lot));

  const operation = node("div", "", "tasks-operation");
  const title = node("strong", task.title);
  if (isNewTask(data, task)) {
    title.prepend(node("span", "New", "tasks-new"));
  }
  operation.append(title);
  if (purchase) operation.append(orderItems(task));
  else if (task.batchId) {
    operation.append(
      node(
        "span",
        [
          "Step " + task.position + " of " + task.stepCount,
          task.quantity,
          task.vendor,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    if (task.instructions) {
      const instructions = node("details", "", "tasks-items");
      instructions.append(
        node("summary", "Instructions"),
        node("span", task.instructions),
      );
      operation.append(instructions);
    }
  } else if (
    task.source !== "development-test" &&
    task.source !== "release-check"
  ) {
    const source =
      task.source === "outside"
        ? featureVisibility().purchasing
          ? task.vendor || "Outside vendor"
          : "Outside operation"
        : "In-house";
    operation.append(
      node(
        "span",
        [
          "Step " +
            task.position +
            (task.stepCount ? " of " + task.stepCount : ""),
          task.quantity,
          source,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  body.append(part, operation);
  if (task.materials?.length) {
    for (const material of task.materials)
      operation.append(
        node(
          "span",
          [
            material.partNumber,
            material.revision &&
              (material.released ? "Rev " : "Draft ") + material.revision,
            material.name || "Material",
            material.location,
            material.required + " " + material.unit,
            material.consumed >= material.required
              ? "Issued"
              : material.reserved + material.consumed >= material.required
                ? "Reserved"
                : "Needs material",
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
  }

  if (data.admin && featureVisibility().team) {
    const department = node("div", "", "tasks-person");
    department.append(
      node("span", "Department · "),
      task.department || "Direct",
    );
    body.append(department);
    const person = node("div", "", "tasks-person");
    if (task.assignee) person.append(node("span", "Assigned to "));
    person.append(task.assignee || "Unassigned");
    if (task.assignee && !task.assigneeId) person.append(" (unlinked)");
    body.append(person);
  } else if (featureVisibility().team && task.department)
    operation.append(
      node("span", task.department + (task.canClaim ? " queue" : "")),
    );
  body.append(progress(task));
  const actions = node("div", "", "tasks-actions");
  if (task.source === "release-check")
    actions.append(workLink(task, "Release checks"));
  if (task.canAssign) {
    actions.append(
      button(
        task.assignee ? "Edit assignment" : "Assign person",
        () => editAssignment(data, task, body, update),
        { small: true, variant: "quiet" },
      ),
    );
  }
  if (task.canClaim) {
    actions.append(
      button("Assign to me", () => update({ ...task, action: "claim" }), {
        variant: "primary",
      }),
    );
  }
  if (task.blocked) {
    actions.append(node("span", task.blocked));
    if (data.admin && task.revisionBlocked && !purchase) {
      actions.append(
        task.dispositionRequired
          ? workLink(task, "Review decision")
          : reviewLink(task, task.sourceOpId),
      );
    } else if (
      data.admin &&
      featureVisibility().team &&
      (!task.canAssign || task.blocked.toLowerCase().includes("vendor"))
    )
      actions.append(
        workLink(
          task,
          purchase
            ? "Review order"
            : task.canAssign
              ? "Review vendor"
              : "Edit assignment",
        ),
      );
  } else if (task.needsPO) {
    if (!featureVisibility().purchasing) {
      actions.append(purchasingNotice(data.admin));
    } else if (data.admin) {
      const link = workLink(task, "Create PO");
      link.className = "ui-button ui-button--primary";
      actions.append(link);
    } else actions.append(draftAction(data, task, operation, update));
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
  body.append(actions);
  if (task.setup) {
    const instructions = node("details", "", "tasks-setup");
    instructions.append(node("summary", "Open manufacturing setup"));
    instructions.ontoggle = () => {
      if (instructions.open && instructions.childElementCount === 1)
        instructions.append(
          setupInstructions({
            ...task.setup,
            scope: "order:" + task.workOrderId,
          }),
        );
    };
    body.append(instructions);
  }
  return row;
}

export function taskList(data, visible, title, update, expanded, engineering) {
  const list = node(
    "div",
    "",
    data.admin && featureVisibility().team
      ? "tasks-list"
      : "tasks-list tasks-list--member",
  );
  if (!engineering) list.classList.add("tasks-production");
  const header = node("div", "", "tasks-labels");
  const labels = visible.some(isOrder)
    ? ["Part", "Task"]
    : ["Part", "Operation"];
  if (data.admin && featureVisibility().team)
    labels.push("Department", "Person");
  labels.push("Status", "Action");
  if (
    !visible.some(
      (task) =>
        task.source === "release-check" ||
        task.canAssign ||
        task.canClaim ||
        task.blocked ||
        task.action ||
        task.needsPO ||
        (data.admin && task.undoLabel),
    )
  ) {
    list.classList.add("tasks-list--readonly");
  }
  for (const label of engineering
    ? labels
    : ["Part", "Operation", "Qty", "Status"])
    header.append(node("span", label));
  if (
    !engineering &&
    visible.some((task) => task.workOrderId && task.workOrderNumber)
  ) {
    list.classList.add("tasks-with-orders");
    header.append(node("span", "Work order"));
  }
  const rows = node("ul");
  rows.setAttribute("aria-label", title + " tasks");
  for (const task of visible)
    rows.append(taskRow(data, task, update, expanded, engineering));
  list.append(header, rows);
  return list;
}
