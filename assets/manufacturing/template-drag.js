// The entire row is draggable by mouse. Touch drag starts on the number,
// leaving the rest of the list available for normal vertical scrolling.
export function bindTemplateDrag(root, move) {
  let source,
    touch,
    blockTap = 0;
  const index = (row) => Number(row.closest(".tpl-line").dataset.index);
  function clear() {
    root
      .querySelectorAll(".tpl-before,.tpl-after")
      .forEach((b) => b.classList.remove("tpl-before", "tpl-after"));
  }
  function mark(target, y) {
    const line = target?.closest(".tpl-line");
    clear();
    if (!source || !root.contains(line)) return -1;
    const row = line.querySelector(".tpl-step"),
      at = index(row),
      from = index(source);
    const box = row.getBoundingClientRect();
    const below =
      y > box.top + box.height * 0.55 ||
      (y >= box.top + box.height * 0.45 && at > from);
    const slot = at + (below ? 1 : 0);
    const to = slot - (slot > from ? 1 : 0);
    if (to !== from) line.classList.add(below ? "tpl-after" : "tpl-before");
    return to;
  }
  function cancel() {
    clear();
    source?.classList.remove("tpl-dragging");
    source = null;
    touch = null;
  }
  function drop(target, y) {
    const from = index(source),
      to = mark(target, y);
    const valid = root.contains(source);
    cancel();
    if (valid && to >= 0 && to !== from) move(from, to);
  }
  root.addEventListener("dragstart", (e) => {
    const row = e.target.closest(".tpl-step[draggable=true]");
    if (!row || touch) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", row.dataset.row);
    source = row;
    row.classList.add("tpl-dragging");
  });
  root.addEventListener("dragover", (e) => {
    if (!source || touch) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    mark(e.target, e.clientY);
  });
  root.addEventListener("drop", (e) => {
    if (!source || touch) return;
    e.preventDefault();
    drop(e.target, e.clientY);
  });
  root.addEventListener("dragend", cancel);
  root.addEventListener("pointerdown", (e) => {
    if (
      !e.isPrimary ||
      e.pointerType !== "touch" ||
      !e.target.matches(".tpl-step[draggable=true] .tpl-number")
    )
      return;
    const row = e.target.closest(".tpl-step");
    touch = { id: e.pointerId, y: e.clientY, row };
    row.setPointerCapture(e.pointerId);
  });
  root.addEventListener("pointermove", (e) => {
    if (!touch || touch.id !== e.pointerId) return;
    if (!source && Math.abs(e.clientY - touch.y) > 7) {
      source = touch.row;
      source.classList.add("tpl-dragging");
    }
    if (source)
      mark(document.elementFromPoint(e.clientX, e.clientY), e.clientY);
  });
  root.addEventListener("pointerup", (e) => {
    if (!touch || touch.id !== e.pointerId) return;
    if (source) {
      blockTap = Date.now() + 350;
      drop(document.elementFromPoint(e.clientX, e.clientY), e.clientY);
    } else touch = null;
  });
  root.addEventListener("pointercancel", () => {
    if (touch) cancel();
  });
  root.addEventListener(
    "click",
    (e) => {
      if (Date.now() < blockTap && e.detail) e.stopImmediatePropagation();
    },
    true,
  );
  root.addEventListener("keydown", (e) => {
    const row = e.target.closest(".tpl-step[draggable=true]");
    if (row && e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const i = index(row);
      move(i, i + (e.key === "ArrowUp" ? -1 : 1));
    }
  });
}
