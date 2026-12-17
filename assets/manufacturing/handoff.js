import { node } from "../workshop-ui.js";
import { action } from "./controls.js";
import { icon } from "./icons.js";
import { operationStatus } from "./workflow.js";

const labels = {
  order: "Mark ordered",
  receive: "Mark received",
};
const undoLabels = {
  ordered: "Undo order",
  received: "Undo receipt",
  completed: "Reopen",
};

export function operationHandoff({
  draft,
  op,
  directory,
  entryDrafts,
  record,
  routes,
}) {
  const root = node("div", "", "mfg-handoff"),
    info = node("div", "", "mfg-next");

  const person = (step) =>
    directory.current("people", step)?.name || step.assignee || "Unassigned";
  const current = () =>
    draft.plan.operations.find(
      (step) => step.title && step.progress?.stage !== "completed",
    );
  const canUndo = () =>
    !!op.progress &&
    draft.plan.operations.findLast((step) => step.progress) === op;
  const handoff = (label, step) => {
    const assigned = node("span", person(step));
    assigned.prepend(icon("person"));
    info.replaceChildren(
      icon("layers"),
      label,
      node("strong", step.title),
      assigned,
    );
  };
  const reveal = (section, step) =>
    section.querySelector('[data-mfg-operation="' + step.id + '"] .mfg-reveal');
  const show = action(
    "Show current operation",
    () => {
      const section = root.closest("[data-section]"),
        step = current();
      if (!step) return;
      const toggle = reveal(section, step);
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
      reveal(section, step)?.focus();
    },
    { read: true },
  );
  const undo = action("", () => {
    if (canUndo()) record("undo");
  });
  const advance = action("", () => {
    const { action } = operationStatus(draft.plan.operations, op);
    if (labels[action] && !directory.blocker(op)) record(action);
  });
  advance.classList.add("mfg-advance");
  root.append(info, show, undo, advance);

  root.update = () => {
    const ops = draft.plan.operations;
    if (!ops.includes(op)) return;
    const { bucket, action } = operationStatus(ops, op);
    root.hidden = bucket === "draft";
    if (root.hidden) return;
    const blocked = directory.blocker(op);
    const next = ops.slice(ops.indexOf(op) + 1).find((step) => step.title);
    if (bucket === "completed")
      info.replaceChildren(
        icon("check"),
        "Completed by",
        node("strong", op.progress.events.at(-1).by),
      );
    else if (bucket === "upcoming") handoff("Waiting for", current());
    else if (blocked)
      info.textContent =
        blocked === "Needs vendor"
          ? "Choose a vendor to continue."
          : "Assign a person to continue.";
    else if (action === "order" || action === "receive")
      info.replaceChildren(
        icon("person"),
        node("strong", person(op)),
        action === "order"
          ? "tracks this order until receipt."
          : "confirms receipt before completion.",
      );
    else if (next) handoff("Next", next);
    else info.replaceChildren(icon("layers"), "Last operation");

    show.hidden = bucket !== "upcoming";
    undo.hidden = !canUndo();
    if (!undo.hidden)
      undo.replaceChildren(icon("undo"), undoLabels[op.progress.stage]);
    advance.hidden = !labels[action] || !!blocked;
    if (!advance.hidden) advance.replaceChildren(icon("check"), labels[action]);
    undo.disabled = advance.disabled =
      draft.busy || draft.dirty || !!entryDrafts.size || !routes.ready;
    undo.title = advance.title = entryDrafts.size
      ? "Finish or cancel the open detail first."
      : "";
  };
  root.update();
  return root;
}
