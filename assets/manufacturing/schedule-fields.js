import { canInventory } from "../inventory-access.js";
import { node } from "../workshop-ui.js";
import { button } from "../ui.js";
import { buildStockTotals, closed, units } from "../work-order-stock.js";
import { customerCoverage, dateStatus, usesStock } from "../order-schedule.js";
import { priorityLabels } from "./lead-time.js";

const reasons = {
  stock: "Build to stock",
  customer: "Customer order",
  internal: "Internal use",
};
const purposes = { prototype: "Prototype", tooling: "Tooling", other: "Other" };

export function scheduleText(job, links = []) {
  return [
    job.buildReason === "internal"
      ? reasons.internal
      : job.stockId
        ? reasons[job.buildReason] || reasons.stock
        : "Untracked build",
    job.customerReference,
    purposes[job.purpose],
    priorityLabels[job.priority || "standard"],
    job.targetDate && "Target " + job.targetDate,
    job.dueDate && "Due " + job.dueDate,
    dateStatus(job),
    ...links
      .filter((row) => row.customerOrderId !== job.customerOrderId)
      .map(
        (row) =>
          "Covers " +
          row.quantity +
          " for " +
          row.reference +
          (row.dueDate ? " due " + row.dueDate : ""),
      ),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function scheduleFields(state, job) {
  const root = node("div", "", "job-schedule-fields");
  function field(label, choices, value) {
    const wrap = node("label"),
      input = node(choices ? "select" : "input", "", "ui-control");
    if (choices)
      for (const [id, text] of Object.entries(choices))
        input.add(new Option(text, id));
    else input.type = "date";
    input.value = value || "";
    input.setAttribute("aria-label", label);
    input.required = true;
    wrap.append(node("span", label), input);
    root.append(wrap);
    return input;
  }
  const stockId = job.stockId || job.outputSourceId;
  const sales = (state.customerOrders || []).filter(
    (s) =>
      s.source === "customer" &&
      usesStock(s, stockId) &&
      units(s.quantity) > units(s.fulfilled) + units(s.cancelled),
  );
  const options = { ...reasons };
  if (job.autoRelease) delete options.internal;
  if (!sales.length && !job.customerOrderId) delete options.customer;
  const reason = field("Build reason", options, job.buildReason || "stock");
  const purpose = field("Purpose", purposes, job.purpose || "prototype");
  const choices = { "": "Select an open order…" };
  for (const sale of sales)
    choices[sale.id] = [
      sale.reference,
      sale.name,
      sale.dueDate || "Set due date first",
    ].join(" · ");
  const customer = field(
    "Customer order",
    choices,
    job.customerOrderId || (sales.length === 1 ? sales[0].id : ""),
  );
  const priority = field(
    "Build priority",
    priorityLabels,
    job.priority || "standard",
  );
  const target = field("Target date", null, job.targetDate);
  const due = field(
    "Due date",
    null,
    job.buildReason === "internal" ? job.dueDate : "",
  );
  const note = node("span", "", "job-schedule-note");
  note.setAttribute("aria-live", "polite");
  root.append(note);
  function show(control, visible) {
    control.parentElement.hidden = control.disabled = !visible;
  }
  function refresh() {
    const internal = reason.value === "internal",
      linked = reason.value === "customer";
    show(purpose, internal);
    show(due, internal);
    show(customer, linked);
    target.required = internal;
    const sale = sales.find((s) => s.id === customer.value);
    customer.setCustomValidity(
      linked && !sale?.dueDate ? "Choose an open order with a due date." : "",
    );
    target.max = internal ? due.value : linked ? sale?.dueDate || "" : "";
    note.textContent = internal
      ? "Both dates are required. Accepted pieces stay out of sellable stock."
      : linked
        ? sale?.dueDate
          ? "Due " +
            sale.dueDate +
            " · Set the deadline on the customer order. Target is optional."
          : "Choose an open customer order with a due date."
        : "Optional target only. Customer demand can take priority.";
  }
  // Changing the selected sale adopts its quoted priority. Other edits,
  // including a deliberate override by the scheduler, must preserve it.
  root.addEventListener("change", (event) => {
    if (
      reason.value === "customer" &&
      [reason, customer].includes(event.target)
    ) {
      const sale = sales.find((s) => s.id === customer.value);
      if (sale?.priority) priority.value = sale.priority;
    }
    refresh();
  });
  refresh();
  function read() {
    return {
      buildReason: reason.value,
      priority: priority.value,
      targetDate: target.value,
      ...(reason.value === "internal" && {
        purpose: purpose.value,
        dueDate: due.value,
      }),
      ...(reason.value === "customer" && { customerOrderId: customer.value }),
    };
  }
  return { root, read, reason };
}

export function schedulePanel(state, job, save, links) {
  const panel = node("details", "", "job-schedule");
  const covered =
    links ||
    customerCoverage(state, buildStockTotals(state).allocations).get(job.id);
  const text = scheduleText(job, covered);
  if (closed(job) || !canInventory(state.access, "editWorkOrder", { job }))
    return node("div", text, "job-schedule");
  const summary = node("summary", "Schedule · " + text);
  panel.append(summary);
  // Build inputs only on demand, so a long To Make list stays light.
  panel.ontoggle = () => {
    if (!panel.open || panel.childElementCount > 1) return;
    const form = node("form");
    const fields = scheduleFields(state, job);
    if (job.customerOrderId) {
      const order = node("a", "Open customer order " + job.customerReference);
      order.href =
        "/inventory.html?" +
        new URLSearchParams({ customerOrder: job.customerOrderId }) +
        "#customer-orders";
      form.append(order);
    }
    const submit = button("Save schedule", null, { small: true });
    submit.type = "submit";
    form.append(fields.root, submit);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        await save({
          action: "editWorkOrder",
          ...(job.recordType === "plannedWorkOrder"
            ? { plannedOrderId: job.id }
            : { workOrderId: job.id }),
          schedule: fields.read(),
        });
      } finally {
        submit.disabled = false;
      }
    };
    panel.append(form);
  };
  return panel;
}
