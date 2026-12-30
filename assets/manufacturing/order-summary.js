import { canInventory } from "../inventory-access.js";
import { schedulePanel } from "./schedule-fields.js";
import { partHref } from "../part-links.js";
import { closed as isClosed } from "../work-order-stock.js";
import { designLink, designLabel } from "./job-design.js";
import { handoff } from "./order-handoff.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { icon } from "./icons.js";
import { cell, edit, field, stamp } from "./controls.js";

// Keep the note input mounted across operation changes. Refresh its value
// only after pending edits have been flushed and the saved record reloaded.
export function orderSummary({
  dialog,
  state,
  order,
  sharedNotes,
  photo,
  orderStatus,
  save,
  switchOrder,
}) {
  const workOrderId = order.id;
  const header = dialog.querySelector(".mfg-caption"),
    heading = header.querySelector("strong"),
    summary = node("div", "", "wo-summary"),
    facts = node("dl", "", "wo-facts");
  summary.setAttribute("role", "group");
  summary.setAttribute("aria-label", "Work order details");
  const choices = edit(node("div", "", "mfg-picker"));
  const panels = node("div", "", "wo-panels");
  const meta = node("span", "", "wo-meta");
  heading.after(meta);
  panels.append(facts, sharedNotes, photo);
  const schedule = node("div");
  summary.append(header, panels, choices, schedule);
  const caption = [order.partNumber, order.partName]
    .filter(Boolean)
    .join(" · ");
  heading.title = order.number + " · " + caption;
  function render(state, order, active) {
    facts.replaceChildren();
    choices.replaceChildren();
    function fact(label, value) {
      const group = node("div");
      const content = node("dd");
      content.append(value);
      group.append(node("dt", label), content);
      facts.append(group);
    }
    const part = node("a", order.partNumber || order.partName);
    part.href = partHref(order, { details: true });
    fact("Part number", part);
    const build = order.assembly?.build;
    if (build) fact("Configuration", build.masterNumber + " · " + build.name);
    fact("Work order", singleOrder ? order.number : picker);
    fact("Current operation", active?.title || "—");
    const readiness = orderStatus(state, order, active);
    const team = featureVisibility().team;
    if (
      active &&
      !isClosed(order) &&
      canInventory(state.access, "editWorkOrder", { job: order, op: active })
    ) {
      const controls = handoff({
        job: order,
        op: active,
        state,
        panel: choices,
        team,
        save,
      });
      fact("Status", controls.status);
      if (team) fact("Assigned to", controls.assigned);
    } else {
      fact("Status", readiness);
      if (active && !isClosed(order) && team)
        fact(
          "Assigned to",
          active.assignee || active.department || "Unassigned",
        );
    }
    fact("Qty", order.quantity + " " + order.unit);
    meta.replaceChildren(
      "Revision ",
      order.releaseId ? designLink(order) : designLabel(order),
      " · Released " + new Date(order.createdAt).toLocaleDateString(),
      order.completedAt
        ? " · Accepted " + order.good + " " + order.unit
        : readiness === "In progress"
          ? ""
          : " · " + readiness,
    );
    meta.title = stamp(order.createdAt);
  }
  const picker = node("select");
  picker.dataset.pageRead = "";
  picker.setAttribute("aria-label", "Work order");
  let singleOrder;

  function refresh(state, order) {
    const jobs = state.workOrders.filter(
      (row) =>
        row.id === workOrderId ||
        (row.projectId === order.projectId &&
          row.itemId === order.itemId &&
          !isClosed(row)),
    );
    singleOrder = jobs.length <= 1;
    const part = node("a", caption);
    part.href = partHref(order, { details: true });
    heading.replaceChildren(order.number + " · ", part);
    schedule.replaceChildren(schedulePanel(state, order, save));
    picker.replaceChildren(
      ...jobs.map((row) => new Option(row.number, row.id)),
    );
    picker.value = workOrderId;
    notes.value = order.notes || "";
    savedText.textContent = order.notes || "—";
    savedText.title = order.notes || "";
    notes.readOnly =
      !!isClosed(order) ||
      !canInventory(state.access, "editWorkOrder", { job: order });
  }
  picker.onchange = () => {
    const id = picker.value;
    picker.value = workOrderId;
    switchOrder(id);
  };

  const notes = field("Work order notes", order.notes, null, {
    kind: "textarea",
    max: 2000,
  });
  notes.rows = 1;
  notes.id = "wo-notes-" + workOrderId;
  notes.placeholder = "Add a note for this order only";
  const noteWrap = node("div", "", "mfg-scoped-note"),
    label = node("label", "Work order notes"),
    scope = node("small", order.number + " only"),
    noteCell = cell("Work order notes", notes, order.notes || "—"),
    savedText = noteCell.querySelector(".mfg-read-cell");
  label.htmlFor = notes.id;
  label.prepend(icon("note"));
  noteWrap.append(label, noteCell, scope);
  facts.after(noteWrap);
  refresh(state, order);
  return {
    root: summary,
    panels,
    notes: { input: notes, reading: savedText },
    render,
    refresh,
  };
}
