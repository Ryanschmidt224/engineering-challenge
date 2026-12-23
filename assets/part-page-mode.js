// Explicit read controls stay usable while part editing actions are concealed.
export function readControl(control) {
  control.dataset.pageRead = "";
  return control;
}
export function partEditing() {
  try {
    return localStorage.getItem("bs-part-page-mode") === "edit";
  } catch {
    return false;
  }
}
export function initPartPageMode(
  root,
  actions,
  ctx,
  { explicit = false } = {},
) {
  root.classList.add("project-part-page");
  if (explicit) root.dataset.pageEditScope = "explicit";
  let editing = partEditing();
  const toggle = window.BSUI.button("", () => {
    if (
      editing &&
      (ctx.client.hasPendingChanges ||
        root.querySelector('[aria-busy="true"]') ||
        ctx.dialog.open)
    ) {
      ctx.notify(
        "Finish saving before leaving edit mode. If a save failed, retry it first.",
      );
      return;
    }
    if (editing && root.querySelector("[data-unsaved-page-edit]")) {
      ctx.notify(
        "Save or cancel your project details before leaving edit mode.",
      );
      return;
    }
    editing = !editing;
    try {
      localStorage.setItem("bs-part-page-mode", editing ? "edit" : "view");
    } catch {}
    if (editing)
      for (const section of root.querySelectorAll("[data-open-in-page-edit]"))
        section.open = true;
    sync();
  });
  function sync() {
    root.classList.toggle("is-editing", editing);
    // Some values (such as operation completion) stay visible in read mode.
    for (const control of root.querySelectorAll("[data-requires-edit]"))
      control.disabled = !editing;
    toggle.textContent = editing ? "Done editing" : "Edit page";
    toggle.classList.toggle("ui-button--primary", editing);
    toggle.setAttribute("aria-pressed", String(editing));
    root
      .querySelectorAll(".project-photo-gallery")
      .forEach((gallery) => gallery.bsSetPhotoEditing?.(editing));
  }
  // Lazy history and instruction content inherit the same reading policy.
  for (const type of [
    "click",
    "change",
    "dragstart",
    "drop",
    "paste",
    "keydown",
  ]) {
    root.addEventListener(
      type,
      (event) => {
        if (editing) return;
        const target = event.target.closest?.(
          "button, input, select, textarea, [data-page-edit]",
        );
        if (type === "paste" && target?.matches("textarea[data-page-read]"))
          return;
        if (
          (type === "paste" || type === "drop") &&
          event.target.closest?.(".bs-photo-paste[data-page-read]")
        )
          return;
        const reorder =
          type === "keydown" &&
          event.altKey &&
          ["ArrowUp", "ArrowDown"].includes(event.key);
        if (
          (explicit
            ? event.target.closest?.("[data-page-edit]")
            : target && !target.hasAttribute("data-page-read")) ||
          reorder ||
          ["dragstart", "drop", "paste"].includes(type)
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
  }
  root.bsEditPage = () => {
    if (!editing) toggle.click();
  };
  actions.append(toggle);
  root.addEventListener("part-content-change", sync);
  sync();
  return toggle;
}
