import { queued, routedTo } from "./departments.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { stepLabel } from "./visibility.js";
import { action } from "./controls.js";
import { operationStatus, resolveEntry } from "./workflow.js";
import { responsible } from "./route-forms.js";
import { actionLabel } from "./route-step.js";

function handoff(batch, step) {
  if (step.kind === "ready") return "At vendor";
  if (step.kind === "pickup" && !batch.transit) return "Ready for pickup";
  return batch.transit ? actionLabel(batch) : stepLabel(step);
}

// The vendor has the parts, but the internal owner still handles follow-up.
function stepOwner(batch, step, team) {
  if (step.kind !== "ready") return responsible(batch, step, team);
  return (
    team.people.find((p) => p.id === step.ownerId)?.name ||
    step.owner ||
    "Unassigned"
  );
}

function timeline(batch, team, collapsed) {
  const { steps, index } = batch,
    step = steps[index],
    next = steps[index + 1];
  const box = node("div", "", "mfg-timeline");
  const info = node("div", "", "mfg-now");
  const trip =
    step && !batch.transit && ["deliver", "pickup"].includes(step.kind);
  const owner = (s) => stepOwner(batch, s, team);
  const nextText = trip
    ? owner(step) +
      " · " +
      (step.kind === "deliver" ? "Confirm delivery" : "Confirm return")
    : next
      ? owner(next) + " · " + stepLabel(next)
      : "";
  const place = [
    batch.location || "Not recorded",
    batch.lot,
    featureVisibility().purchasing && batch.orderNumber,
  ]
    .filter(Boolean)
    .join(" · ");
  info.append(
    node(
      "strong",
      !step
        ? "Batch complete"
        : step.kind === "ready"
          ? "Waiting for " + (batch.vendor || "the vendor") + " to finish."
          : handoff(batch, step) + " · " + owner(step),
    ),
    node("span", "Location · " + place),
  );
  if (step?.kind === "ready")
    info.append(node("span", "Follow-up · " + owner(step)));
  if (nextText) info.append(node("span", "Next · " + nextText));
  const list = node("ol");
  list.setAttribute("aria-label", "Batch sequence");
  steps.forEach((s, i) => {
    const li = node("li"),
      desc = node("span", "", "mfg-step-text");
    li.dataset.phase = i < index ? "done" : i === index ? "now" : "later";
    if (i === index) li.setAttribute("aria-current", "step");
    const title = i === index ? handoff(batch, s) : stepLabel(s);
    desc.append(node("span", title), node("small", owner(s)));
    const label =
      i < index
        ? "Complete"
        : i === index
          ? "Current"
          : i === index + 1
            ? "Next"
            : "";
    if (label) desc.append(node("b", label));
    li.append(node("span", i < index ? "✓" : String(i + 1), "mfg-mark"), desc);
    list.append(li);
  });
  const toggle = action(
    "",
    () => {
      if (collapsed.has(batch.id)) collapsed.delete(batch.id);
      else collapsed.add(batch.id);
      sync();
    },
    { read: true },
  );
  function sync() {
    list.hidden = collapsed.has(batch.id);
    toggle.textContent = list.hidden ? "Show step list" : "Hide step list";
    toggle.setAttribute("aria-expanded", String(!list.hidden));
  }
  sync();
  box.append(info, toggle, list);
  return box;
}

export function operationInfo(operations, op, routes, directory, next) {
  const phase = operationStatus(operations, op);
  const batch = routes.batchFor(op),
    step = batch?.steps[batch.index];
  const linked = routes.status(op);
  const current = phase.bucket === "ready",
    complete = phase.bucket === "completed";
  const owner = step
    ? stepOwner(batch, step, routes.team)
    : routedTo(
        op,
        directory.current("people", op) ||
          resolveEntry(routes.team?.people || [], op.assigneeId, op.assignee),
      );
  const vendor =
    op.source === "outside"
      ? directory.current("vendors", op)?.name || op.vendor || "Unassigned"
      : "In house";
  const label = complete
    ? "Complete"
    : current
      ? "Current"
      : phase.bucket === "draft"
        ? "Draft"
        : op === next
          ? "Next"
          : "Not started";
  const task = step
    ? handoff(batch, step)
    : complete
      ? "Completed"
      : linked && !linked.received && !featureVisibility().purchasing
        ? "On hold"
        : linked?.label ||
          (current && (queued(op) ? "In queue" : directory.blocker(op))) ||
          phase.label;
  return {
    op,
    owner,
    vendor,
    batch,
    step,
    current,
    complete,
    task,
    label,
    linked,
    bucket: phase.bucket,
  };
}
export function completedSteps(host, entries, team) {
  const list = node("details", "", "mfg-history");
  list.append(node("summary", "Completed Steps"));
  for (const { op, owner, batch, complete } of entries) {
    const steps = batch?.steps.slice(0, batch.index);
    if (steps?.length)
      for (const step of steps)
        list.append(
          node(
            "div",
            [
              op.title,
              batch.lot,
              stepLabel(step),
              stepOwner(batch, step, team),
            ].join(" · "),
            "mfg-finished",
          ),
        );
    else if (complete)
      list.append(node("div", op.title + " · " + owner, "mfg-finished"));
  }
  if (list.childElementCount > 1) host.append(list);
}

export function showTimeline(panel, entry, team, collapsed) {
  if (panel.batch === entry.batch) return;
  panel.batch = entry.batch;
  panel.replaceChildren();
  if (entry.batch) panel.append(timeline(entry.batch, team, collapsed));
}
