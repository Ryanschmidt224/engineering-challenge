// Labels, rather than column indices, keep widths attached to the same fields
// as photos and optional columns are toggled.
// The two summary tables have less space and keep independent widths.
const storageKey = (view) =>
  view === "bom" ? "bs-bom-layout" : "bs-bom-layout-" + view;
const memory = new Map();
function layout(view = "bom") {
  if (memory.has(view)) return memory.get(view);
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey(view)));
  } catch {}
  const data = {
    order: Array.isArray(saved?.order)
      ? [...new Set(saved.order.filter((label) => typeof label === "string"))]
      : [],
    widths:
      saved?.widths &&
      typeof saved.widths === "object" &&
      !Array.isArray(saved.widths)
        ? saved.widths
        : {},
  };
  memory.set(view, data);
  return data;
}
function save(view) {
  try {
    localStorage.setItem(storageKey(view), JSON.stringify(layout(view)));
  } catch {
    /* Keep the current tab usable with storage disabled. */
  }
}
export function resetBOMColumns() {
  memory.set("bom", { order: [], widths: {} });
  try {
    localStorage.removeItem(storageKey("bom"));
  } catch {}
}

// Newly shown fields keep their default slots until explicitly reordered.
export function orderBOMColumns(labels) {
  const saved = layout().order.filter((label) => labels.includes(label));
  let index = 0;
  return labels.map((label) =>
    saved.includes(label) ? saved[index++] : label,
  );
}

export function setupBOMColumns(table, { onReorder, view = "bom" } = {}) {
  const headers = Array.from(table.tHead.rows[0].cells),
    labels = headers.map((th) => th.textContent),
    state = layout(view),
    group = document.createElement("colgroup"),
    cols = headers.map(() => group.appendChild(document.createElement("col")));
  table.classList.add("project-bom-table");
  table.prepend(group);

  function move(from, to, focus = false) {
    if (to < 0 || to >= labels.length || from === to) return;
    const next = labels.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    // Keep hidden columns in their previous slots.
    let i = 0;
    state.order = state.order
      .map((label) => (labels.includes(label) ? next[i++] : label))
      .concat(next.slice(i));
    save(view);
    onReorder();
    if (focus) {
      const handle = Array.from(
        document.getElementsByClassName("project-column-resizer"),
      ).find(
        (el) =>
          el.getAttribute("aria-label") ===
          "Resize " + labels[from] + " column",
      );
      handle?.focus();
    }
  }

  // Use the browser's natural table layout until a column is sized. Snapshot
  // the other visible widths during a drag so adjacent columns don't jump.
  const measure = () => headers.map((th) => th.getBoundingClientRect().width);
  function apply(widths) {
    table.style.tableLayout = "fixed";
    table.style.width = widths.reduce((sum, width) => sum + width, 0) + "px";
    widths.forEach((w, i) => (cols[i].style.width = w + "px"));
  }
  const clamp = (w) => Math.max(56, Math.min(1600, Math.round(w)));
  function restore() {
    table.style.width = table.style.tableLayout = "";
    cols.forEach((col) => (col.style.width = ""));
    if (
      !labels.some((label) => Number.isFinite(state.widths[label])) ||
      !table.offsetWidth
    )
      return;
    apply(
      measure().map((width, i) =>
        Number.isFinite(state.widths[labels[i]])
          ? clamp(state.widths[labels[i]])
          : width,
      ),
    );
  }
  // A summary may start collapsed. Wait for a measurable table and refit
  // automatic columns when the tree splitter or viewport changes the space.
  let available = 0,
    dragging = false;
  const viewport = table.parentElement;
  function fit() {
    if (dragging || !viewport.clientWidth || available === viewport.clientWidth)
      return;
    available = viewport.clientWidth;
    restore();
  }
  new ResizeObserver(fit).observe(viewport);
  queueMicrotask(fit);

  headers.forEach((th, index) => {
    const label = labels[index],
      handle = window.BSUI.button("", null, {
        variant: "quiet",
        small: true,
        className: "project-column-resizer",
      });
    const help =
      "Drag to resize. Double-click or press Enter to reset. Use the left and right arrows to adjust width." +
      (onReorder ? " Alt + arrow moves the column." : "");
    th.setAttribute("aria-label", label);
    handle.setAttribute("aria-label", "Resize " + label + " column");
    handle.setAttribute("aria-description", help);
    handle.setAttribute(
      "aria-keyshortcuts",
      "ArrowLeft ArrowRight Enter" +
        (onReorder ? " Alt+ArrowLeft Alt+ArrowRight" : ""),
    );
    handle.title = "Drag to resize. Double-click to reset.";
    th.append(handle);
    function reset() {
      delete state.widths[label];
      save(view);
      restore();
    }
    function resize(widths, width, commit) {
      const next = widths.slice();
      next[index] = clamp(width);
      apply(next);
      if (commit) {
        state.widths[label] = next[index];
        save(view);
      }
    }
    handle.ondblclick = reset;
    handle.onkeydown = (e) => {
      if (dragging) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        reset();
        return;
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.altKey && !onReorder) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.key === "ArrowLeft" ? -1 : 1;
      if (e.altKey) return move(index, index + step, true);
      const widths = measure();
      resize(widths, widths[index] + (e.shiftKey ? 1 : 20) * step, true);
    };
    handle.onpointerdown = (e) => {
      e.stopPropagation();
      if (e.button !== 0 || !e.isPrimary || dragging) return;
      e.preventDefault();
      const widths = measure(),
        start = e.clientX;
      handle.setPointerCapture(e.pointerId);
      // Keep focus-triggered tooltips out of the way while dragging.
      const escape = (event) => {
        if (event.key === "Escape") finish();
      };
      document.addEventListener("keydown", escape, true);
      dragging = true;
      th.dataset.sizing = "";
      function finish(event) {
        if (event && event.pointerId !== e.pointerId) return;
        document.removeEventListener("keydown", escape, true);
        handle.onpointermove = handle.onpointerup = null;
        handle.onpointercancel = handle.onlostpointercapture = null;
        dragging = false;
        delete th.dataset.sizing;
        if (handle.hasPointerCapture(e.pointerId))
          handle.releasePointerCapture(e.pointerId);
        if (event && event.clientX !== start)
          resize(widths, widths[index] + event.clientX - start, true);
        else restore();
        fit();
      }
      handle.onpointermove = (event) => {
        if (event.pointerId !== e.pointerId) return;
        resize(widths, widths[index] + event.clientX - start, false);
      };
      handle.onpointerup = finish;
      handle.onpointercancel = handle.onlostpointercapture = () => finish();
    };
    if (!onReorder) return;
    th.title = "Drag to move this column";
    th.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      const start = e.clientX;
      let target;
      function clear() {
        if (target) delete target.dataset.drop;
        target = null;
      }
      function track(event) {
        if (event.pointerId !== e.pointerId) return;
        clear();
        if (Math.abs(event.clientX - start) < 5) return;
        const hit = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest("th");
        if (hit === th || !headers.includes(hit)) return;
        const box = hit.getBoundingClientRect();
        // Dropping on the middle of a header replaces its visible position.
        const fraction = (event.clientX - box.left) / box.width;
        target = hit;
        target.dataset.drop =
          fraction < (target.cellIndex < index ? 0.65 : 0.35)
            ? "before"
            : "after";
      }
      th.setPointerCapture(e.pointerId);
      th.onpointermove = track;
      th.onpointerup = (event) => {
        if (event.pointerId !== e.pointerId) return;
        track(event);
        if (!target) return;
        const to =
          target.cellIndex +
          (target.dataset.drop === "after" ? 1 : 0) -
          (index < target.cellIndex ? 1 : 0);
        clear();
        move(index, to);
      };
      th.onlostpointercapture = () => {
        clear();
        th.onpointermove = th.onpointerup = null;
      };
    };
  });
}
