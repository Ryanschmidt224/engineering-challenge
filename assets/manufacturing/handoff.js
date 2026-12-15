import { node } from "../workshop-ui.js";
import { beginActivity } from "../activity-feedback.js";
import { action } from "./controls.js";
import { icon } from "./icons.js";
import { operationStatus } from "./workflow.js";

const labels = {
  order: "Mark ordered",
  receive: "Mark received",
  complete: "Complete operation",
};
const undoLabels = {
  ordered: "Undo order",
  received: "Undo receipt",
  completed: "Reopen",
};

export function operationHandoff({
  ctx,
  draft,
  op,
  directory,
  entryDrafts,
  render,
}) {
  const root = node("div", "", "mfg-handoff"),
    info = node("div", "", "mfg-next"),
    message = node("span", "", "mfg-handoff-error");
  message.setAttribute("role", "status");
  message.hidden = true;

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
  const undo = action("", () => record("undo"));
  const advance = action("", () => {
    const { action } = operationStatus(draft.plan.operations, op);
    if (action && !directory.blocker(op)) record(action);
  });
  advance.classList.add("mfg-advance");
  root.append(info, message, show, undo, advance);

  async function record(transition) {
    if (
      !root.isConnected ||
      draft.busy ||
      entryDrafts.size ||
      (transition === "undo" && !canUndo())
    )
      return;
    const section = root.closest("[data-section]");
    const finish = beginActivity(root, "Recording progress…");
    message.hidden = true;
    try {
      await draft.advance(op, transition);
      render();
      reveal(section, op)?.focus({ preventScroll: true });
    } catch (error) {
      if (error.status === 401) return ctx.signIn();
      message.textContent =
        error instanceof TypeError || error instanceof SyntaxError
          ? "Could not verify progress. Try again or reload this part."
          : error.message;
      message.hidden = false;
      if (!root.isConnected) ctx.notify(message.textContent);
    } finally {
      finish();
    }
  }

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
    advance.hidden = !action || !!blocked;
    if (!advance.hidden) advance.replaceChildren(icon("check"), labels[action]);
    undo.disabled = advance.disabled =
      draft.busy || draft.dirty || !!entryDrafts.size;
    undo.title = advance.title = entryDrafts.size
      ? "Finish or cancel the open detail first."
      : "";
  };
  root.update();
  return root;
}
