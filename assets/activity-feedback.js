// One pending indicator for the whole UI. Callers own the operation and errors.
const make = (tag, className = "") => {
  const element = document.createElement(tag);
  element.className = className;
  return element;
};
export function activity(label = "Working…") {
  const root = make("div", "ui-activity"),
    progress = make("progress"),
    message = make("span");
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  root.append(progress, message);
  const update = (text = "", busy = false) => {
    message.textContent = text;
    progress.hidden = !busy;
    progress.setAttribute("aria-label", text || label);
    root.hidden = !text && !busy;
  };
  update(label, true);
  return { root, progress, message, update };
}
const active = new WeakMap();
export function beginActivity(container, label = "Working…") {
  // Keep feedback visible without moving the page or multiplying indicators
  // when an operation starts another operation. Dialogs need their own top layer.
  const host = container.closest("dialog") || document.body;
  let entry = active.get(host);
  if (!entry) {
    const feedback = activity(label);
    feedback.root.classList.add("ui-activity--floating");
    entry = { feedback, tasks: new Map() };
    active.set(host, entry);
    host.append(feedback.root);
  }
  const id = Symbol();
  entry.tasks.set(id, label);
  entry.feedback.update(label, true);
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    entry.tasks.delete(id);
    if (entry.tasks.size)
      entry.feedback.update([...entry.tasks.values()].at(-1), true);
    else {
      entry.feedback.root.remove();
      active.delete(host);
    }
  };
}
