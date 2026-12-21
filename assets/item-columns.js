// Keep widths attached to fields, even when the user changes visible columns.
// Pinned widths are independent of the space distributed to automatic columns.
const widths = {
  number: 136,
  name: 193,
  owner: 178,
  mfg: 198,
  type: 126,
  revision: 117,
  qty: 70,
  available: 107,
  where: 155,
  committed: 140,
  producing: 165,
  bin: 140,
  manufacturer: 165,
  mpn: 160,
};

// At narrower widths give the part name enough space for its thumbnail.
// Lower the automatic defaults only. An explicitly sized column stays put.
const compact = {
  number: 96,
  name: 166,
  owner: 132,
  mfg: 132,
  type: 86,
  revision: 72,
  qty: 68,
  available: 94,
  where: 146,
};

export function itemSizing(table, prefs, save) {
  const viewport = table.parentElement;
  const group = document.createElement("colgroup");
  table.prepend(group);
  let keys = [],
    handles = [],
    sizes = [],
    drag = false;
  const minimum = (i) =>
    keys[i] === "where" || (!keys.includes("where") && i === keys.length - 1)
      ? 115
      : 68;
  const clamp = (n, i) => Math.max(minimum(i), Math.min(1600, Math.round(n)));
  function apply(next) {
    sizes = next;
    table.style.width = next.reduce((n, w) => n + w, 0) + "px";
    table.dataset.pin = String(
      keys[0] === "number" && next[0] < viewport.clientWidth * 0.55,
    );
    for (const [i, n] of next.entries()) {
      group.children[i].style.width = n + "px";
      handles[i].setAttribute("aria-valuenow", n);
      handles[i].setAttribute("aria-valuetext", n + " pixels");
    }
  }
  function layout() {
    if (drag || !keys.length) return;
    const small = viewport.clientWidth < 640;
    const compressed = !small && viewport.clientWidth < 1260;
    const auto = keys.map((k) => !Number.isFinite(prefs.widths[k]));
    const next = keys.map((k, i) =>
      !auto[i]
        ? clamp(prefs.widths[k], i)
        : small && k === "number"
          ? 108
          : compressed
            ? (compact[k] ?? widths[k])
            : widths[k],
    );
    let extra = viewport.clientWidth - next.reduce((n, w) => n + w, 0);
    let space = next.reduce((n, w, i) => n + (auto[i] ? w : 0), 0);
    if (extra > 0 && space)
      next.forEach((w, i) => {
        if (!auto[i]) return;
        const addition = Math.round((extra * w) / space);
        next[i] += addition;
        extra -= addition;
        space -= w;
      });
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
    const next = sizes.slice();
    for (const i of indices) {
      const key = keys[i],
        header = rows[0].cells[i];
      pen.font = getComputedStyle(header).font;
      let width = pen.measureText(header.textContent).width + 60;
      if (rows.length > 1) {
        const first = rows[1].cells[i];
        pen.font = getComputedStyle(first.querySelector("a") || first).font;
        const padding =
          key === "where"
            ? 98
            : ["type", "owner", "mfg"].includes(key)
              ? 64
              : 32;
        for (let r = 1; r < rows.length; r++) {
          const cell = rows[r].cells[i];
          const label =
            cell.querySelector("select")?.selectedOptions[0]?.textContent ??
            cell.querySelector("summary")?.textContent ??
            cell.textContent;
          const photo = cell.querySelector(".project-row-photo");
          const offset = photo ? photo.offsetWidth + 8 : 0;
          width = Math.max(
            width,
            pen.measureText(label).width + padding + offset,
          );
        }
      }
      next[i] = prefs.widths[key] = clamp(width, i);
    }
    apply(next);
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
      apply(next);
      save();
    };
    grip.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary || drag) return;
      e.preventDefault();
      drag = true;
      const start = sizes.slice();
      grip.classList.add("item-resizing");
      grip.setPointerCapture(e.pointerId);
      function update(event) {
        const next = start.slice();
        next[index] = clamp(start[index] + event.clientX - e.clientX, index);
        apply(next);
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
        } else apply(start);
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
      layout();
    },
    fitAll() {
      fit(keys.map((_, i) => i));
    },
  };
}
