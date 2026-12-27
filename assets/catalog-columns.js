import { checkbox } from "./workshop-ui.js";

// With tabular numbers the computed font shorthand can be empty. Canvas
// would silently measure at its default 10px instead of the displayed size.
function measuredFont(element) {
  const style = getComputedStyle(element);
  return [
    style.fontStyle,
    style.fontWeight,
    style.fontSize,
    style.fontFamily,
  ].join(" ");
}

// A directory must keep at least one visible link to the underlying record.
export function fieldChoices(
  target,
  fields,
  selected,
  onChange,
  identity = [],
) {
  const inputs = new Map();
  const sync = () => {
    const visible = identity.filter((key) => selected.has(key));
    for (const key of identity)
      inputs.get(key).disabled = visible.length === 1 && visible[0] === key;
  };
  target.replaceChildren();
  for (const [key, label] of fields) {
    const option = checkbox(label, selected.has(key), (enabled) => {
      if (enabled) selected.add(key);
      else selected.delete(key);
      sync();
      onChange(key);
    });
    const input = option.querySelector("input");
    input.dataset.field = key;
    inputs.set(key, input);
    target.append(option);
  }
  sync();
}

// Focus alone leaves a partially visible header clipped. Scroll only the
// table, and keep the divider visible even for an oversized column.
export function revealColumn(viewport, element) {
  const bounds = viewport.getBoundingClientRect();
  const left = bounds.left + viewport.clientLeft;
  const width = Math.min(bounds.width, viewport.clientWidth);
  const box = element.getBoundingClientRect();
  const right = box.right - left - width;
  if (right > 0) viewport.scrollLeft += Math.ceil(right);
  else if (box.left < left && box.width <= width)
    viewport.scrollLeft -= Math.ceil(left - box.left);
}

// Each directory supplies field metrics. Keep saved widths on the field even
// when a user moves, hides or restores it, or changes the preview pane width.
export function catalogSizing(
  table,
  prefs,
  save,
  {
    viewport = table.parentElement,
    widths,
    compact = {},
    fitViewport = false,
    numberKey,
    minWidth = () => 68,
    cellWidth,
    grid,
  },
) {
  const group = document.createElement("colgroup");
  table.prepend(group);
  let keys = [],
    handles = [],
    sizes = [],
    drag = false;
  const minimum = (i) => minWidth(keys[i], i, keys);
  const clamp = (n, i) => Math.max(minimum(i), Math.min(1600, Math.round(n)));
  function apply(next) {
    sizes = next;
    table.style.width = next.reduce((n, w) => n + w, 0) + "px";
    // Expandable summaries and order buttons keep their native semantics.
    // Align those grid rows to the exact same tracks as table cells.
    if (grid) {
      grid.style.setProperty(
        "--order-tracks",
        next.map((width) => width + "px").join(" "),
      );
      grid.style.setProperty("--order-width", table.style.width);
    }
    table.dataset.pin = String(
      !!numberKey &&
        keys[0] === numberKey &&
        next[0] < viewport.clientWidth * 0.55,
    );
    for (const [i, n] of next.entries()) {
      group.children[i].style.width = n + "px";
      handles[i].setAttribute("aria-valuenow", n);
      handles[i].setAttribute("aria-valuetext", n + " pixels");
    }
  }
  const available = () =>
    Math.min(
      viewport.clientWidth,
      Math.floor(viewport.getBoundingClientRect().width),
    );

  // Consume spare space in automatic columns before introducing overflow.
  // Prefer columns after the pointer so the divider follows the cursor.
  function makeRoom(next, index = -1) {
    const width = available();
    let excess = next.reduce((sum, n) => sum + n, 0) - width;
    if (width < 640 || excess <= 0) return;
    const room = next.map((n, i) => {
      const key = keys[i];
      if (index === i || Number.isFinite(prefs.widths[key])) return 0;
      const floor = Math.max(
        minimum(i),
        Math.round((compact[key] ?? widths[key]) * 0.8),
      );
      return Math.max(0, n - floor);
    });
    function shrink(start, end) {
      let total = room.slice(start, end).reduce((sum, n) => sum + n, 0);
      for (let i = start; i < end && total && excess; i++) {
        const amount = Math.min(
          room[i],
          Math.round((excess * room[i]) / total),
        );
        next[i] -= amount;
        excess -= amount;
        total -= room[i];
      }
    }
    shrink(index + 1, keys.length);
    if (index > 0) shrink(0, index);
  }
  // Saved work order widths are preferences. Reconcile any leftover space
  // against the visible list, without overwriting preferences on pane resize.
  function fillViewport(next, index = -1) {
    if (!fitViewport || available() < 640) return;
    let delta = available() - next.reduce((total, n) => total + n, 0);
    // Keep saved dividers in place and extend the last visible field
    // through the right edge, including after a drag or Fit all.
    if (delta >= 0) {
      next[next.length - 1] += delta;
      return;
    }
    const adjust = (i) => {
      const change = Math.max(minimum(i) - next[i], delta);
      next[i] += change;
      delta -= change;
    };
    if (index >= 0) {
      for (let i = index + 1; i < next.length && delta; i++) adjust(i);
      for (let i = index - 1; i >= 0 && delta; i--) adjust(i);
      if (delta) adjust(index);
    } else {
      let room = next.reduce((sum, n, i) => sum + n - minimum(i), 0);
      for (let i = 0; room && delta && i < next.length; i++) {
        const share = next[i] - minimum(i);
        const change = Math.max(-share, Math.round((delta * share) / room));
        next[i] += change;
        delta -= change;
        room -= share;
      }
    }
  }
  function resize(next, index) {
    makeRoom(next, index);
    fillViewport(next, index);
    apply(next);
    revealColumn(viewport, handles[index]);
  }
  function layout() {
    if (drag || !keys.length) return;
    const small = viewport.clientWidth < 640;
    const compressed = !small && viewport.clientWidth < 1260;
    const auto = keys.map((k) => !Number.isFinite(prefs.widths[k]));
    const next = keys.map((k, i) =>
      !auto[i]
        ? clamp(prefs.widths[k], i)
        : small && k === numberKey
          ? 108
          : compressed
            ? (compact[k] ?? widths[k])
            : widths[k],
    );
    makeRoom(next);
    let extra = available() - next.reduce((n, w) => n + w, 0);
    let space = next.reduce((n, w, i) => n + (auto[i] ? w : 0), 0);
    if (extra > 0 && space)
      next.forEach((w, i) => {
        if (!auto[i]) return;
        const addition = Math.round((extra * w) / space);
        next[i] += addition;
        extra -= addition;
        space -= w;
      });
    fillViewport(next);
    apply(next);
  }
  // A fresh measure includes all loaded rows, unwrapped, plus the affordance
  // for the column's icon, disclosure, selector, or assignment menu.
  function fit(indices) {
    const pen = document.createElement("canvas").getContext("2d");
    const rows = Array.from(table.rows).filter(
      (r) =>
        r.cells.length === keys.length &&
        r.cells[0]?.hasAttribute("data-field"),
    );
    if (grid)
      for (const row of grid.querySelectorAll(".order-fields"))
        if (row.children.length === keys.length)
          rows.push({ cells: row.children });
    if (!rows.length) return;
    const next = sizes.slice();
    for (const i of indices) {
      const key = keys[i],
        header = rows[0].cells[i];
      pen.font = measuredFont(header.querySelector("button") || header);
      let width = pen.measureText(header.textContent).width + 60;
      if (rows.length > 1) {
        const first = rows[1].cells[i];
        pen.font = measuredFont(
          first.querySelector("a, .project-catalog-link") || first,
        );
        for (let r = 1; r < rows.length; r++) {
          const cell = rows[r].cells[i];
          const photo = cell.querySelector(".project-row-photo");
          const offset = photo ? photo.offsetWidth + 8 : 0;
          width = Math.max(width, cellWidth(cell, key, pen) + offset);
        }
      }
      next[i] = prefs.widths[key] = clamp(width, i);
    }
    if (indices.length === 1) resize(next, indices[0]);
    else {
      fillViewport(next);
      apply(next);
    }
    save();
  }
  function handle(key, title, index) {
    const grip = document.createElement("span");
    grip.className = "item-divider";
    grip.tabIndex = 0;
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-label", "Resize " + title + " column");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-valuemin", minimum(index));
    grip.setAttribute("aria-valuemax", "1600");
    grip.title =
      "Drag or use arrow keys to resize. Double-click or press Enter to fit.";
    grip.ondblclick = () => fit([index]);
    grip.onkeydown = (e) => {
      if (drag) return;
      if (e.key === "Enter") {
        e.preventDefault();
        fit([index]);
        return;
      }
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const next = sizes.slice();
      next[index] = prefs.widths[key] = clamp(
        next[index] + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 16),
        index,
      );
      resize(next, index);
      save();
    };
    grip.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary || drag) return;
      e.preventDefault();
      drag = true;
      const start = sizes.slice();
      const scroll = viewport.scrollLeft;
      grip.classList.add("item-resizing");
      grip.setPointerCapture(e.pointerId);
      function update(event) {
        const next = start.slice();
        next[index] = clamp(start[index] + event.clientX - e.clientX, index);
        resize(next, index);
      }
      function finish(event) {
        if (event && event.pointerId !== e.pointerId) return;
        document.removeEventListener("keydown", escape, true);
        grip.onpointermove =
          grip.onpointerup =
          grip.onlostpointercapture =
          grip.onpointercancel =
            null;
        if (grip.hasPointerCapture(e.pointerId))
          grip.releasePointerCapture(e.pointerId);
        grip.classList.remove("item-resizing");
        drag = false;
        if (event && event.clientX !== e.clientX) {
          update(event);
          prefs.widths[key] = sizes[index];
          save();
        } else {
          apply(start);
          viewport.scrollLeft = scroll;
        }
      }
      function escape(event) {
        if (event.key === "Escape") finish();
      }
      document.addEventListener("keydown", escape, true);
      grip.onpointermove = update;
      grip.onpointerup = finish;
      grip.onpointercancel = grip.onlostpointercapture = () => finish();
    };
    return grip;
  }
  let previous = 0;
  new ResizeObserver(() => {
    if (previous !== viewport.clientWidth) {
      previous = viewport.clientWidth;
      layout();
    }
  }).observe(viewport);
  return {
    setup(columns) {
      keys = columns.map(([key]) => key);
      group.replaceChildren(...keys.map(() => document.createElement("col")));
      handles = columns.map(([key, title], i) => {
        const grip = handle(key, title, i);
        table.tHead.rows[0].cells[i].append(grip);
        return grip;
      });
      // The workspace list builds its table off screen and then mounts
      // the preview beside it. Measure after that synchronous mount so a
      // first keyboard resize cannot start from a zero-width viewport.
      if (viewport.isConnected) layout();
      else queueMicrotask(layout);
    },
    fitAll() {
      fit(keys.map((_, i) => i));
    },
  };
}
