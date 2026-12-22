import { revealColumn } from "./catalog-columns.js";

// The sort button doubles as a drag handle. Resize grips are siblings, so
// moving a divider never moves a field or triggers sorting.
export function enableColumnOrder(head, move) {
  if (head.cells.length < 2) return;
  let active = false;
  for (const source of head.cells) {
    const button = source.querySelector("button");
    button.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
    button.setAttribute(
      "aria-description",
      "Drag or press Alt and the left or right arrow key to move this column.",
    );
    button.addEventListener("keydown", (event) => {
      if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key))
        return;
      event.preventDefault();
      const index = source.cellIndex;
      const next = index + (event.key === "ArrowLeft" ? -1 : 1);
      if (!active && next >= 0 && next < head.cells.length) move(index, next);
    });

    let suppressClick = false;
    button.addEventListener(
      "click",
      (event) => {
        if (!suppressClick || !event.detail) return;
        event.stopImmediatePropagation();
        event.preventDefault();
      },
      true,
    );
    button.addEventListener("pointerdown", (event) => {
      if (active || event.button !== 0 || !event.isPrimary) return;
      const { pointerId, clientX: start } = event;
      const viewport = head.closest("table").parentElement;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      let target, frame, x, y;
      active = true;
      suppressClick = false;
      button.setPointerCapture(pointerId);

      function mark(next) {
        if (target === next) return;
        target?.classList.remove("catalog-drop-before", "catalog-drop-after");
        target = next;
        if (!target) return;
        revealColumn(viewport, target);
        target.classList.add(
          target.cellIndex < source.cellIndex
            ? "catalog-drop-before"
            : "catalog-drop-after",
        );
      }
      function hit() {
        const cell = document.elementFromPoint(x, y)?.closest("th");
        return cell?.parentElement === head ? cell : null;
      }
      function update() {
        if (!source.isConnected) return cancel();
        const cell = hit();
        mark(cell === source ? null : cell);
        if (!cell) return;
        const { left, right } = viewport.getBoundingClientRect();
        const distance = x < left + 28 ? -12 : x > right - 28 ? 12 : 0;
        const before = viewport.scrollLeft;
        if (distance) viewport.scrollLeft += distance;
        if (viewport.scrollLeft !== before)
          frame = requestAnimationFrame(update);
      }
      function cancel() {
        active = false;
        listeners.abort();
        cancelAnimationFrame(frame);
        mark(null);
        source.classList.remove("catalog-moving");
        if (button.hasPointerCapture(pointerId))
          button.releasePointerCapture(pointerId);
      }
      function track(e) {
        if (e.pointerId !== pointerId) return;
        x = e.clientX;
        y = e.clientY;
        if (Math.abs(x - start) >= 6) suppressClick = true;
        if (e.type === "pointerup") {
          const end = suppressClick && hit();
          cancel();
          if (end && end !== source) move(source.cellIndex, end.cellIndex);
        } else if (suppressClick) {
          source.classList.add("catalog-moving");
          cancelAnimationFrame(frame);
          update();
        }
      }
      button.addEventListener("pointermove", track, options);
      button.addEventListener("pointerup", track, options);
      button.addEventListener("lostpointercapture", cancel, options);
      button.addEventListener("pointercancel", cancel, options);
      window.addEventListener("blur", cancel, options);
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          suppressClick = true;
          cancel();
        },
        { ...options, capture: true },
      );
    });
  }
}
