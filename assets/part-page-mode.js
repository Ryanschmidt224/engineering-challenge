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
export function initPartPageMode(root, actions, ctx) {
  root.classList.add("project-part-page");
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
    editing = !editing;
    try {
      localStorage.setItem("bs-part-page-mode", editing ? "edit" : "view");
    } catch {}
    sync();
  });
  function sync() {
    root.classList.toggle("is-editing", editing);
    root
      .closest(".project-panes")
      ?.classList.toggle("project-part-reading", !editing);
    toggle.textContent = editing ? "Done editing" : "Edit page";
    toggle.setAttribute("aria-pressed", String(editing));
    (root.closest(".project-panes") || root)
      .querySelectorAll("[data-reorderable]")
      .forEach((el) => {
        el.draggable = editing;
      });
    if (!editing)
      root
        .querySelectorAll(".project-photo-gallery")
        .forEach((gallery) => gallery.bsFinishPhotoEditing?.());
    root.querySelectorAll(".project-build-controls").forEach((el) => {
      el.inert = !editing;
    });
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
        const reorder =
          type === "keydown" &&
          event.altKey &&
          ["ArrowUp", "ArrowDown"].includes(event.key);
        if (
          (target && !target.hasAttribute("data-page-read")) ||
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
  root.addEventListener(
    "contextmenu",
    (event) => {
      if (
        !editing &&
        event.target.closest("[data-reorderable]") &&
        !event.target.closest('[data-section="work-instructions"]')
      )
        event.stopImmediatePropagation();
    },
    true,
  );
  root.bsEditPage = () => {
    if (!editing) toggle.click();
  };
  actions.append(toggle);
  root.addEventListener("part-content-change", sync);
  sync();
}
