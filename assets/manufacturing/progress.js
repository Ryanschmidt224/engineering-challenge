import { node } from "../workshop-ui.js";
import { readControl } from "../part-page-mode.js";
import { action } from "./controls.js";
import { operationStatus, resolveEntry } from "./workflow.js";
import { responsible } from "./route-forms.js";
import { actionLabel } from "./route-step.js";

function handoff(batch, step) {
  if (step.kind === "ready") return "At vendor";
  if (step.kind === "pickup" && !batch.transit) return "Ready for pickup";
  return batch.transit ? actionLabel(batch) : step.label;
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
      ? owner(next) + " · " + next.label
      : "";
  const place = [batch.location || "Not recorded", batch.lot, batch.orderNumber]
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
    const title = i === index ? handoff(batch, s) : s.label;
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

function describe(operations, op, routes, directory) {
  const linked = routes.status(op);
  const state = linked || operationStatus(operations, op);
  const missing =
    !linked && state.bucket === "ready" ? directory.blocker(op) : "";
  const bucket = missing ? "blocked" : state.bucket;
  const batch = routes.batchFor(op);
  const step = batch?.steps[batch.index];
  const number = step
    ? "Step " + (batch.index + 1) + " of " + batch.steps.length
    : "";
  const owner = step
    ? stepOwner(batch, step, routes.team)
    : directory.current("people", op)?.name ||
      resolveEntry(routes.team?.people || [], op.assigneeId, op.assignee)
        ?.name ||
      op.assignee ||
      "Unassigned";
  let label = state.label;
  if (missing) label = "Blocked · " + missing;
  else if (step) label = handoff(batch, step);
  else if (bucket === "completed") label = "Complete";
  else if (bucket === "upcoming") label = "Not started";
  else if (label === "Ready") label = "Ready to start";
  else if (state.orderId && label === "Draft") label = "Draft PO";
  else if (state.orderId && label === "Partial") label = "Partially received";
  return { op, state, missing, bucket, batch, step, number, owner, label };
}

function header(summary, data, unavailable) {
  summary.replaceChildren();
  summary.hidden = !data.length;
  if (!data.length) return;
  if (unavailable) {
    summary.append(node("strong", "Workflow unavailable", "mfg-current"));
    return;
  }
  const bar = node("span", "", "mfg-track"),
    meter = node("span", "", "mfg-meter");
  bar.setAttribute("aria-hidden", "true");
  for (const { bucket } of data) {
    const segment = node("i");
    segment.dataset.bucket = bucket;
    bar.append(segment);
  }
  const done = data.filter((x) => x.bucket === "completed").length;
  meter.append(bar, node("span", done + " of " + data.length + " complete"));
  summary.append(meter);
  if (done === data.length) {
    summary.append(node("strong", "All operations complete", "mfg-current"));
    return;
  }
  // A second active lot or order must remain distinguishable from the
  // sequential operation, even when Manufacturing is collapsed.
  data.forEach(({ bucket, op, step, number, owner, label, state }, i) => {
    if (!["ready", "blocked"].includes(bucket)) return;
    const line = node("strong", "", "mfg-current");
    line.dataset.bucket = bucket;
    const flag =
      bucket === "blocked"
        ? "Blocked"
        : step || state.orderId || op.progress
          ? "Now"
          : "Ready";
    const detail = step
      ? number + " · " + label
      : label === "Ready to start"
        ? "Assigned to " + owner
        : label.replace(/^Blocked · /, "");
    line.append(
      node("span", flag, "mfg-flag"),
      node(
        "span",
        "Operation " + (i + 1) + " of " + data.length + " · " + op.title,
      ),
      node("span", detail),
    );
    summary.append(line);
  });
}

function showRow(row, entry, i, next, team, collapsed, unavailable) {
  const { op, state, missing, bucket, batch, number, owner } = entry;
  row.showReferences(state);
  row.dataset.bucket = bucket;
  const link = row.querySelector(".mfg-task");
  link.textContent = entry.step ? entry.label : missing || state.label;
  link.setAttribute(
    "aria-label",
    op.title + " · " + link.textContent + " · My tasks",
  );
  link.title = "View " + op.title + " in My tasks";
  const reveal = row.querySelector(".mfg-reveal");
  const mark = reveal.querySelector(".mfg-mark");
  if (!mark) return;
  mark.textContent =
    bucket === "completed" ? "✓" : bucket === "blocked" ? "!" : String(i + 1);
  const overview = reveal.querySelector(".mfg-overview");
  const status =
    unavailable && bucket !== "completed"
      ? "Workflow unavailable"
      : [entry.label, number].filter(Boolean).join(" · ");
  overview.replaceChildren(
    node("strong", op.title),
    node("span", status, "mfg-state"),
    node("span", owner),
  );
  // Keep the disclosure's accessible description for its live entry and setup counts.
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", [op.title, status, owner].join(" · "));
  row.querySelector(".mfg-timeline,.mfg-now")?.remove();
  if (unavailable) return;
  if (
    batch &&
    (bucket === "ready" || reveal.getAttribute("aria-expanded") === "true")
  ) {
    reveal.after(timeline(batch, team, collapsed));
  } else if (bucket === "ready" || bucket === "blocked") {
    const info = node("div", "", "mfg-now");
    if (missing)
      info.append(
        node(
          "strong",
          missing === "Needs vendor"
            ? "Choose a vendor to continue."
            : "Assign a person to continue.",
        ),
      );
    else if (op.source === "outside")
      info.append(
        node(
          "strong",
          [op.vendor, state.number].filter(Boolean).join(" · ") ||
            "Outside vendor",
        ),
      );
    else info.append(node("strong", owner + " can start this operation."));
    if (next)
      info.append(node("span", "Next · " + next.op.title + " · " + next.owner));
    else info.append(node("span", "Last operation"));
    reveal.after(info);
  }
}

export function manufacturingProgress(
  section,
  tabs,
  content,
  switchView,
  directory,
) {
  const collapsed = new Set();
  const summary = node("span", "", "mfg-progress");
  section.title.after(summary);
  const history = action("Completed Steps", () => switchView("completed"), {
    read: true,
  });
  tabs.append(history);
  const label = node("label", "", "mfg-filter"),
    hide = readControl(node("input"));
  hide.type = "checkbox";
  label.append(hide, "Hide completed");
  tabs.after(label);
  const empty = node(
    "p",
    "All operations complete. Uncheck Hide completed to review them.",
    "mfg-empty",
  );
  function filter() {
    const rows = [...content.querySelectorAll(".mfg-operation")];
    for (const row of rows)
      row.hidden = hide.checked && row.dataset.bucket === "completed";
    for (const step of content.querySelectorAll(
      '.mfg-timeline [data-phase="done"]',
    ))
      step.hidden = hide.checked;
    empty.hidden = !rows.length || rows.some((row) => !row.hidden);
  }
  hide.addEventListener("change", filter);
  const update = (operations, routes, view, find) => {
    const entries = operations.map((op) =>
      describe(operations, op, routes, directory),
    );
    const data = entries.filter((x) => x.op.title.trim());
    const firstUpcoming = data.find((x) => x.bucket === "upcoming");
    if (firstUpcoming) firstUpcoming.label = "Next operation";
    header(summary, data, routes.unavailable);
    const done = data.some(
      (x) => x.bucket === "completed" || x.batch?.index > 0,
    );
    history.hidden = !data.length;
    history.setAttribute("aria-pressed", String(view === "completed"));
    label.hidden = view !== "operations" || (!done && !hide.checked);
    if (view === "completed") {
      content.replaceChildren();
      for (const { op, batch, state } of data) {
        const steps = batch?.steps.slice(0, batch.index);
        if (steps?.length) {
          for (const step of steps)
            content.append(
              node(
                "div",
                "✓ " +
                  op.title +
                  " · " +
                  batch.lot +
                  " · " +
                  step.label +
                  " · " +
                  stepOwner(batch, step, routes.team),
                "mfg-finished",
              ),
            );
        } else if (state.bucket === "completed")
          content.append(
            node(
              "div",
              "✓ " + op.title + (op.assignee ? " · " + op.assignee : ""),
              "mfg-finished",
            ),
          );
      }
      if (!content.childElementCount)
        content.append(
          node(
            "p",
            routes.unavailable
              ? "Workflow unavailable."
              : "No completed steps yet.",
            "mfg-empty",
          ),
        );
      return;
    }
    if (view !== "operations") return;
    for (const entry of entries) {
      const row = find(entry.op);
      if (!row) continue;
      const i = data.indexOf(entry);
      showRow(
        row,
        entry,
        i,
        data.slice(i + 1).find((x) => x.bucket !== "completed"),
        routes.team,
        collapsed,
        routes.unavailable,
      );
    }
    content.querySelector(".mfg-table")?.append(empty);
    filter();
  };
  update.reveal = () => {
    hide.checked = false;
    filter();
  };
  return update;
}
