// A tap still opens the name editor or details. Only movement reorders.
export function operationGrip(grip, row, list, move) {
  const sequence = row === grip;
  grip.classList.add("mfg-draggable");
  grip.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
  grip.setAttribute(
    "aria-description",
    "In edit mode, drag or press Alt and the up or down arrow key to reorder.",
  );

  const editable = () =>
    grip.isConnected &&
    !grip.disabled &&
    !grip.closest("[inert]") &&
    grip.closest(".project-part-page.is-editing");
  // Dropping anywhere on the adjacent row exchanges the two rows.
  const below = (other) =>
    Boolean(
      row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  function place(destination) {
    if (!destination?.dataset.mfgOperation || !editable()) return;
    const content = sequence ? list : list.parentElement;
    const scroll = list.scrollTop;
    move(destination.dataset.mfgOperation, below(destination));

    // Keep keyboard focus on the moved row, independently of the open editor.
    if (sequence) list.scrollTop = scroll;
    const target = '[data-mfg-operation="' + row.dataset.mfgOperation + '"]';
    const moved = content.querySelector(
      sequence ? target : target + " .mfg-reveal",
    );
    moved?.focus({ preventScroll: true });
    moved?.scrollIntoView({ block: "nearest" });
  }

  let active = false,
    ignoreClick = false;
  grip.addEventListener("keydown", (event) => {
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    if (active || !editable()) return;
    event.preventDefault();
    place(
      event.key === "ArrowDown"
        ? row.nextElementSibling
        : row.previousElementSibling,
    );
  });
  grip.addEventListener(
    "click",
    (event) => {
      if (!ignoreClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  grip.addEventListener("pointerdown", (start) => {
    if (!start.isPrimary || start.button !== 0 || active) return;
    ignoreClick = false;
    if (!editable()) return;
    // On touch screens, leave the rest of the sequence available for scrolling.
    if (
      sequence &&
      start.pointerType === "touch" &&
      !row.firstElementChild.contains(start.target)
    )
      return;
    const { pointerId, clientY: startY } = start;
    // Start scrolling while the pointer is still over a visible row, before
    // the sticky header intercepts the drop.
    const top = parseFloat(getComputedStyle(grip).scrollMarginTop) || 0;
    const first = list.querySelector("[data-mfg-operation]") || list;
    grip.setPointerCapture(pointerId);
    active = true;
    const listeners = new AbortController();
    const options = { signal: listeners.signal, capture: true };
    let x, y, frame, target;
    function mark(next) {
      if (next === target) return;
      target?.classList.remove("mfg-drop-before", "mfg-drop-after");
      target = next;
      if (target)
        target.classList.add(
          below(target) ? "mfg-drop-after" : "mfg-drop-before",
        );
    }
    function hit() {
      const over = document
        .elementFromPoint(x, y)
        ?.closest("[data-mfg-operation]");
      return over && over !== row && list.contains(over) ? over : null;
    }
    function tick() {
      if (!editable()) return cancel();
      const bounds = list.getBoundingClientRect();
      if (x >= bounds.left && x <= bounds.right) {
        if (sequence) {
          const header = list.firstElementChild.getBoundingClientRect();
          if (y < header.bottom + 10) list.scrollBy(0, -7);
          else if (y > bounds.bottom - 10) list.scrollBy(0, 7);
        } else if (y < top + 45) {
          // The ruler above the first operation is not a drop target.
          const hidden = top - first.getBoundingClientRect().top;
          if (hidden > 1) window.scrollBy(0, -Math.min(14, hidden));
        } else if (
          y > window.innerHeight - 45 &&
          bounds.bottom > window.innerHeight
        )
          window.scrollBy(0, 14);
      }
      mark(hit());
      frame = requestAnimationFrame(tick);
    }
    function cancel() {
      listeners.abort();
      active = false;
      cancelAnimationFrame(frame);
      mark(null);
      row.classList.remove("mfg-drag-source");
      if (grip.hasPointerCapture(pointerId))
        grip.releasePointerCapture(pointerId);
    }
    function track(event) {
      if (event.pointerId !== pointerId) return;
      ({ clientX: x, clientY: y } = event);
      if (event.type === "pointermove") {
        if (frame == null && Math.abs(y - startY) >= 6) {
          ignoreClick = true;
          row.classList.add("mfg-drag-source");
          tick();
        }
        return;
      }
      const destination =
        event.type === "pointerup" && frame != null ? hit() : null;
      cancel();
      if (destination) place(destination);
    }
    // The initiating control can disappear on rerender during capture.
    for (const event of [
      "pointermove",
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ])
      document.addEventListener(event, track, options);
    window.addEventListener("blur", cancel, { signal: listeners.signal });
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          ignoreClick = true;
          cancel();
        }
      },
      options,
    );
  });
}
