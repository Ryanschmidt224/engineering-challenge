import { node } from "../workshop-ui.js";
import { readControl } from "../part-page-mode.js";
import { action } from "./controls.js";
import { operationStatus } from "./workflow.js";
import { responsible } from "./route-forms.js";
import { actionLabel } from "./route-step.js";

function handoff(batch, step) {
  if (step.kind === "ready") return "At vendor";
  if (step.kind === "pickup" && !batch.transit) return "Ready for pickup";
  return batch.transit ? actionLabel(batch) : step.label;
}

function timeline(batch, team) {
  const box = node("div", "", "mfg-timeline"),
    { steps, index } = batch;
  const step = steps[index],
    next = steps[index + 1];
  const info = node("div", "", "mfg-now");
  const trip =
    step && !batch.transit && ["deliver", "pickup"].includes(step.kind);
  const owner = (s) => responsible(batch, s, team);
  const nextText = trip
    ? owner(step) +
      " · " +
      (step.kind === "deliver" ? "Confirm delivery" : "Confirm return")
    : next
      ? owner(next) + " · " + next.label
      : "";
  const detail = node("div");
  detail.append(
    node(
      "strong",
      step ? handoff(batch, step) + " · " + owner(step) : "Batch complete",
    ),
  );
  if (step?.kind === "ready")
    detail.append(
      node(
        "div",
        "Follow-up · " +
          (team.people.find((p) => p.id === step.ownerId)?.name ||
            step.owner ||
            "Unassigned"),
      ),
    );
  if (nextText) detail.append(node("div", "Next · " + nextText));
  const place = node("div");
  place.append(
    node("strong", "Location · " + (batch.location || "Not recorded")),
    node(
      "div",
      [
        batch.lot,
        batch.orderNumber,
        "Steps · " + index + " of " + steps.length + " done",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  info.append(detail, place);
  const list = node("ol");
  steps.forEach((s, i) => {
    const li = node("li");
    li.dataset.phase = i < index ? "done" : i === index ? "now" : "later";
    if (i === index) li.setAttribute("aria-current", "step");
    li.append(
      node("span", i < index ? "✓" : String(i + 1), "mfg-mark"),
      node("span", s.label),
      node("small", owner(s)),
    );
    list.append(li);
  });
  box.append(info, list);
  return box;
}

export function manufacturingProgress(
  section,
  tabs,
  content,
  switchView,
  directory,
) {
  const summary = node("span", "", "mfg-progress"),
    meter = node("span", "", "mfg-meter");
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
    empty.hidden = !rows.length || rows.some((row) => !row.hidden);
  }
  hide.addEventListener("change", filter);
  const update = (operations, routes, view, find) => {
    const list = operations.filter((op) => op.title.trim());
    const data = list.map((op) => {
      const state = routes.status(op) || operationStatus(operations, op);
      const batch = routes.batchFor(op);
      return { op, state, batch };
    });
    const done = data.filter((x) => x.state.bucket === "completed").length;
    const current = data.filter((x) => x.state.bucket === "ready");
    const focus = current.find((x) => x.batch || x.state.orderId) || current[0];
    summary.replaceChildren();
    summary.hidden = !list.length;
    if (list.length) {
      const active = focus?.batch;
      const currentStep = active?.steps[active.index];
      const title = focus
        ? [
            focus.op.title,
            focus.batch
              ? handoff(active, currentStep) +
                " · " +
                responsible(active, currentStep, routes.team) +
                " · Step " +
                (active.index + 1) +
                " of " +
                active.steps.length
              : (!focus.state.orderId && directory.blocker(focus.op)) ||
                focus.state.label,
          ].join(" · ")
        : "All operations complete";
      const bar = node("span", "", "mfg-track");
      bar.setAttribute("aria-hidden", "true");
      for (const { state } of data) {
        const segment = node("i");
        segment.dataset.bucket = state.bucket;
        bar.append(segment);
      }
      meter.replaceChildren(
        bar,
        node("span", done + " of " + list.length + " done"),
      );
      summary.append(
        node(
          "strong",
          routes.unavailable
            ? "Workflow unavailable"
            : title +
                (current.length > 1 ? " (+" + (current.length - 1) + ")" : ""),
        ),
        meter,
      );
    }
    history.hidden = !list.length;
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
                  responsible(batch, step, routes.team),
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
    data.forEach(({ op, state, batch }, i) => {
      const row = find(op);
      if (!row) return;
      const mark = row.querySelector(".mfg-mark");
      mark.textContent = state.bucket === "completed" ? "✓" : String(i + 1);
      row.querySelector(".mfg-timeline")?.remove();
      if (batch && row.querySelector('.mfg-reveal[aria-expanded="true"]'))
        row.firstElementChild.after(timeline(batch, routes.team));
    });
    content.querySelector(".mfg-table")?.append(empty);
    filter();
  };
  update.reveal = () => {
    hide.checked = false;
    filter();
  };
  return update;
}
