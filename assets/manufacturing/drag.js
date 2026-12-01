// Pointer capture lets the same handle reorder rows with a mouse or touch.
export function operationGrip(grip, row, list, move) {
  let pointer = null,
    start,
    x,
    y,
    frame,
    target,
    after;
  function clearTarget() {
    target?.classList.remove("mfg-drop-before", "mfg-drop-after");
    target = null;
  }
  function findTarget() {
    clearTarget();
    const hit = document
      .elementFromPoint(x, y)
      ?.closest("[data-mfg-operation]");
    if (!hit || hit === row || !list.contains(hit)) return;
    const box = hit.firstElementChild.getBoundingClientRect();
    target = hit;
    after = y > box.top + box.height / 2;
    hit.classList.add(after ? "mfg-drop-after" : "mfg-drop-before");
  }
  function tick() {
    if (!row.isConnected) return stop(true);
    const bounds = list.getBoundingClientRect();
    if (x >= bounds.left && x <= bounds.right) {
      if (y < 45) window.scrollBy(0, -14);
      else if (y > window.innerHeight - 45) window.scrollBy(0, 14);
    }
    findTarget();
    frame = requestAnimationFrame(tick);
  }
  function stop(cancel) {
    if (pointer === null) return;
    const captured = pointer,
      chosen = target?.dataset.mfgOperation;
    pointer = null;
    cancelAnimationFrame(frame);
    frame = null;
    clearTarget();
    row.classList.remove("mfg-drag-source");
    if (grip.hasPointerCapture(captured)) grip.releasePointerCapture(captured);
    if (!cancel && chosen) move(chosen, after);
  }
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointer !== null) return;
    pointer = event.pointerId;
    start = event.clientY;
    grip.setPointerCapture(pointer);
  });
  grip.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer) return;
    ({ clientX: x, clientY: y } = event);
    if (frame == null && Math.abs(y - start) >= 4) {
      row.classList.add("mfg-drag-source");
      tick();
    }
  });
  grip.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pointer) return;
    if (frame != null) {
      ({ clientX: x, clientY: y } = event);
      findTarget();
    }
    stop(false);
  });
  for (const event of ["pointercancel", "lostpointercapture"])
    grip.addEventListener(event, () => stop(true));
  grip.addEventListener("keydown", (event) => {
    if (event.key === "Escape") stop(true);
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const down = event.key === "ArrowDown";
    const adjacent = down ? row.nextElementSibling : row.previousElementSibling;
    if (adjacent?.dataset.mfgOperation)
      move(adjacent.dataset.mfgOperation, down);
  });
}
