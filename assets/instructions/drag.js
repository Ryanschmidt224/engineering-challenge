// Pointer capture supports mouse/touch; only the instruction pane auto-scrolls.
export function dragHandle(handle, { pane, kind, id, drop, notify }) {
  handle.style.touchAction = "none";
  handle.setAttribute("aria-label", "Drag to reorder");
  let session = null,
    frame = 0,
    ghost = null,
    target = null;
  const clearTarget = () => {
    if (target) {
      target.element.classList.remove(
        "wi-drop-before",
        "wi-drop-after",
        "wi-drop-inside",
      );
      target = null;
    }
  };
  function stop(cancel = false) {
    if (!session) return;
    const active = session;
    session = null;
    cancelAnimationFrame(frame);
    ghost?.remove();
    ghost = null;
    pane.classList.remove("wi-dragging");
    const chosen = target;
    clearTarget();
    if (handle.hasPointerCapture(active.pointerId))
      handle.releasePointerCapture(active.pointerId);
    if (!cancel && active.started && chosen) drop(chosen);
  }
  function tick() {
    if (!session?.started) return;
    if (!pane.isConnected) {
      stop(true);
      return;
    }
    const box = pane.getBoundingClientRect(),
      { x, y } = session;
    if (x >= box.left && x <= box.right) {
      const edge = 52;
      const speed =
        y < box.top + edge
          ? -Math.min(18, Math.max(0, (box.top + edge - y) / 3))
          : y > box.bottom - edge
            ? Math.min(18, Math.max(0, (y - box.bottom + edge) / 3))
            : 0;
      pane.scrollTop += speed;
    }
    ghost.style.left = x + 14 + "px";
    ghost.style.top = y + 14 + "px";
    const hit = document.elementFromPoint(
      x,
      Math.min(box.bottom - 4, Math.max(box.top + 4, y)),
    );
    clearTarget();
    if (hit && pane.contains(hit)) {
      const tile = hit.closest(
        kind === "step" ? "[data-wi-step]" : "[data-wi-entry]",
      );
      if (
        tile &&
        (kind === "step" ? tile.dataset.wiStep : tile.dataset.wiEntry) !== id
      ) {
        const rect = tile.getBoundingClientRect(),
          after = y > rect.top + rect.height / 2;
        target = {
          element: tile,
          stepId: tile.closest("[data-wi-step]").dataset.wiStep,
          entryId: kind === "entry" ? tile.dataset.wiEntry : null,
          after,
        };
        tile.classList.add(after ? "wi-drop-after" : "wi-drop-before");
      } else if (kind === "entry") {
        const list =
          hit.closest("[data-wi-list]") || hit.closest("[data-wi-step]");
        if (list) {
          target = {
            element: list,
            stepId: list.dataset.wiList || list.dataset.wiStep,
            entryId: null,
            after: true,
          };
          list.classList.add("wi-drop-inside");
        }
      }
    }
    frame = requestAnimationFrame(tick);
  }
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || session) return;
    event.preventDefault();
    event.stopPropagation();
    session = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
    };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!session || event.pointerId !== session.pointerId) return;
    session.x = event.clientX;
    session.y = event.clientY;
    if (
      !session.started &&
      Math.hypot(session.x - session.startX, session.y - session.startY) > 5
    ) {
      session.started = true;
      pane.classList.add("wi-dragging");
      ghost = document.createElement("div");
      ghost.className = "wi-drag-ghost";
      ghost.textContent = kind === "step" ? "Moving step" : "Moving entry";
      document.body.append(ghost);
      tick();
    }
  });
  handle.addEventListener("pointerup", () => stop());
  handle.addEventListener("pointercancel", () => stop(true));
  handle.addEventListener("lostpointercapture", () => stop(true));
  handle.addEventListener("keydown", (e) => {
    if (e.key === "Escape") stop(true);
  });
  return () => stop(true);
}
