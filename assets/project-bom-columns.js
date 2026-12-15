// Labels, rather than column indices, keep widths attached to the same fields
// as photos and optional columns are toggled.
const key = "bs-bom-layout";
let memory;
function layout() {
  if (memory) return memory;
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {}
  memory = {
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
  return memory;
}
function save() {
  try {
    localStorage.setItem(key, JSON.stringify(layout()));
  } catch {
    /* Keep the current tab usable with storage disabled. */
  }
}
export function resetBOMColumns() {
  memory = { order: [], widths: {} };
  try {
    localStorage.removeItem(key);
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

export function setupBOMColumns(table, onReorder) {
  const headers = Array.from(table.tHead.rows[0].cells),
    labels = headers.map((th) => th.textContent),
    state = layout(),
    group = document.createElement("colgroup"),
    cols = headers.map(() => group.appendChild(document.createElement("col")));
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
    save();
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
  if (labels.some((label) => Number.isFinite(state.widths[label]))) {
    // The view can be built before its section is attached to the document.
    queueMicrotask(() => {
      if (!table.isConnected || !table.offsetWidth) return;
      apply(
        measure().map((w, i) =>
          Number.isFinite(state.widths[labels[i]])
            ? clamp(state.widths[labels[i]])
            : w,
        ),
      );
    });
  }
  headers.forEach((th, index) => {
    const label = labels[index],
      handle = window.BSUI.button("", null, {
        variant: "quiet",
        small: true,
        className: "project-column-resizer",
      });
    th.setAttribute("aria-label", label);
    th.title = "Drag to move this column";
    handle.setAttribute("aria-label", "Resize " + label + " column");
    handle.setAttribute(
      "aria-keyshortcuts",
      "ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight",
    );
    handle.title =
      "Drag or use left and right arrows to resize. Alt + arrow moves the column.";
    th.append(handle);
    function resize(widths, width, commit) {
      const next = widths.slice();
      next[index] = clamp(width);
      apply(next);
      if (commit) {
        state.widths[label] = next[index];
        save();
      }
    }
    handle.onkeydown = (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.key === "ArrowLeft" ? -1 : 1;
      if (e.altKey) return move(index, index + step, true);
      const widths = measure();
      resize(widths, widths[index] + 20 * step, true);
    };
    handle.onpointerdown = (e) => {
      e.stopPropagation();
      if (e.button !== 0 || !e.isPrimary) return;
      const widths = measure(),
        start = e.clientX,
        fixed = table.style.tableLayout === "fixed";
      let changed = false;
      handle.setPointerCapture(e.pointerId);
      handle.onpointermove = (event) => {
        if (event.pointerId !== e.pointerId || event.clientX === start) return;
        changed = true;
        resize(widths, widths[index] + event.clientX - start, false);
      };
      handle.onpointerup = (event) => {
        if (event.pointerId !== e.pointerId || event.clientX === start) return;
        changed = false;
        resize(widths, widths[index] + event.clientX - start, true);
      };
      handle.onlostpointercapture = () => {
        handle.onpointermove = handle.onpointerup = null;
        if (!changed) return;
        if (fixed) return apply(widths);
        table.style.width = table.style.tableLayout = "";
        cols.forEach((col) => (col.style.width = ""));
      };
    };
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
