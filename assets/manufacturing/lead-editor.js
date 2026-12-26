import { node } from "../workshop-ui.js";
import { field, labeled, select } from "./controls.js";
import {
  operationLeadTime,
  priorityLabels,
  timingDefaults,
} from "./lead-time.js";

const priorities = Object.entries(priorityLabels);
const daysLabel = (days) => (days === 1 ? "1 workday" : days + " workdays");

export function operationEstimateText(lead) {
  const time = lead.days == null ? [] : [daysLabel(lead.days)];
  if (lead.reason) time.push(lead.reason);
  if (lead.fee == null) time.push("Confirm expedite fee");
  else if (lead.fee) time.push("$" + lead.fee.toFixed(2) + " expedite fee");
  return time.join(" · ");
}

// Pair each editor with the same value in read mode. Programmatic defaults
// are examples, so keep them distinct from the values a buyer entered.
function control(input, display) {
  const box = node("div", "", "mfg-cell");
  const reading = node("span", display(), "mfg-read-cell");
  box.append(input, reading);
  input.addEventListener("change", () => {
    reading.textContent = display();
  });
  return box;
}

export function renderLeadEditor({ content, op, plan, save }) {
  const section = node("div", "", "mfg-lead");
  const summary = node("strong");
  const route = node("span");
  const basic = node("div", "", "mfg-lead-priority");
  const grid = node("div", "", "mfg-lead-grid");
  const outside = op.source === "outside";
  const defaults = timingDefaults(op);
  const operationPriority = select(
    "Operation priority",
    [["", "Use part priority"], ...priorities],
    op.priority ?? "",
    (next) => {
      if (next) op.priority = next;
      else delete op.priority;
      save();
    },
  );
  const partPriority = select(
    "Part priority",
    priorities,
    plan.priority ?? "standard",
    (next) => {
      plan.priority = next;
      save();
    },
  );
  for (const [label, input] of [
    ["Part priority", partPriority],
    ["Operation priority", operationPriority],
  ])
    basic.append(
      labeled(
        label,
        control(input, () => input.selectedOptions[0].textContent),
      ),
    );

  function entry(key, label, fee = false) {
    const input = field(
      label,
      op.timing?.[key],
      (next) => {
        if (next == null) {
          delete op.timing?.[key];
          if (!Object.keys(op.timing ?? {}).length) delete op.timing;
        } else {
          op.timing ??= {};
          op.timing[key] = next;
        }
        save();
      },
      { kind: fee ? "number" : "whole" },
    );
    if (fee) input.step = "0.01";
    else input.max = "3650";
    input.placeholder = defaults[key] ?? "—";
    return control(input, () => op.timing?.[key] ?? input.placeholder);
  }

  grid.append(
    node("span", "Priority"),
    node("span", outside ? "Lead days" : "Queue days"),
    node("span", "Fee / batch ($)"),
  );
  for (const [key, label] of priorities) {
    grid.append(
      node("span", label),
      entry(key, label + " workdays"),
      key === "p1" || key === "p2"
        ? entry(key + "Fee", label + " expedite fee", true)
        : node("span", "—"),
    );
  }
  summary.setAttribute("aria-live", "polite");
  section.append(
    node("strong", "Lead time"),
    basic,
    grid,
    node(
      "span",
      outside
        ? "Use the vendor’s total workdays for the batch."
        : "Add queue days to setup and the longer cycle per part (machine or labor), rounded up to 8-hour workdays.",
    ),
  );
  if (defaults.standard)
    section.append(
      node("span", "Heat treat uses 15 / 3 / 9 workdays unless changed."),
    );
  section.append(
    node(
      "span",
      "Leave Filler blank until capacity is known. Enter $0 for a confirmed free expedite.",
    ),
    summary,
    route,
  );
  content.append(section);
  return (quantity) => {
    const lead = operationLeadTime(op, quantity, plan.priority);
    summary.textContent =
      (op.title || "Operation") +
      " · " +
      priorityLabels[lead.priority] +
      " · " +
      operationEstimateText(lead);
    // A complete route can only be timed when every step is understood.
    const steps = plan.operations.map((step) =>
      step.title ? operationLeadTime(step, quantity, plan.priority).days : null,
    );
    route.textContent =
      "Full route after materials arrive · " +
      (steps.includes(null)
        ? "Lead time incomplete"
        : daysLabel(steps.reduce((total, days) => total + days, 0)));
  };
}
