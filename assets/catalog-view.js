import { node } from "./workshop-ui.js";
import { viewMode } from "./view-mode.js";

function toggle(label, checked) {
  const outer = node("label", "", "project-catalog-toggle");
  const input = node("input");
  input.type = "checkbox";
  input.checked = checked;
  outer.append(input, label);
  return { outer, input };
}

// Use the photo variant appropriate to the space, keeping the fallback visible
// until a successful load. A missing or expired image never hides the title.
export function catalogPhoto(name, src, preview, empty) {
  const box = node(
    "span",
    preview ? empty : "",
    preview ? "project-preview-photo" : "project-row-photo",
  );
  if (!preview) {
    box.setAttribute("aria-hidden", "true");
    box.dataset.initial = name.trim().charAt(0).toUpperCase();
  }
  if (src) {
    const image = node("img");
    image.alt = "";
    image.loading = preview ? "eager" : "lazy";
    image.onload = () => {
      delete box.dataset.initial;
      box.replaceChildren(image);
    };
    image.onerror = () => image.remove();
    image.src = src;
    box.append(image);
  }
  return box;
}

// The host owns the fields, sorting and paging. The same controls, split
// pane and keyboard behavior work with a table or a collection of tiles.
export function catalogView({
  label,
  storageKey,
  groupLabel,
  previewLabel,
  photos = true,
  detailsOnly = false,
  list,
  saved,
  remember,
  render,
}) {
  const { button } = window.BSUI;
  const mode = viewMode({ label, storageKey, onChange: render }),
    controls = node("div", "", "project-catalog-view"),
    thumbs = toggle("Thumbnails", saved?.thumbnails !== false),
    grouped = toggle(groupLabel, !!saved?.grouped),
    pane = toggle(
      "Preview pane",
      typeof saved?.preview === "boolean"
        ? saved.preview
        : matchMedia("(min-width: 1050px)").matches,
    ),
    shell = node("div", "", "project-catalog-body"),
    preview = node("aside", "", "project-preview"),
    handle = node("div", "", "project-catalog-handle"),
    collapsed = new Set(),
    cards = new Map();
  let width = saved?.width,
    selected = saved?.selected;
  // Parts keeps the shared keyboard selection and divider, but its layout
  // is always Details, even if this browser used to open in Tiles.
  const expand = detailsOnly
    ? button(
        "‹",
        () => {
          pane.input.checked = true;
          updatePreview();
          remember();
          preview.querySelector("button")?.focus({ preventScroll: true });
        },
        { variant: "quiet", small: true },
      )
    : null;
  if (detailsOnly) {
    mode.select.value = "details";
    thumbs.input.checked = grouped.input.checked = false;
    expand.classList.add("items-expand");
    expand.setAttribute("aria-label", "Open preview");
    expand.hidden = true;
  }
  preview.setAttribute("aria-label", previewLabel);
  controls.append(mode.root, grouped.outer);
  if (photos) controls.append(thumbs.outer);
  controls.append(pane.outer);
  handle.hidden = preview.hidden = true;
  shell.append(list, handle, preview);
  if (detailsOnly) shell.append(expand);
  grouped.input.onchange = () => {
    collapsed.clear();
    render();
  };
  thumbs.input.onchange = render;
  pane.input.onchange = () => {
    updatePreview();
    remember();
  };

  function resize(value) {
    width = Math.min(45, Math.max(23, Math.round(value)));
    shell.style.setProperty("--catalog-preview-width", width + "%");
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuetext", width + "%");
  }
  handle.tabIndex = 0;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Preview width");
  handle.setAttribute("aria-valuemin", "23");
  handle.setAttribute("aria-valuemax", "45");
  resize(Number.isFinite(width) ? width : 28);
  handle.onpointerdown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.focus();
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = (event) => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    const rect = shell.getBoundingClientRect();
    resize((100 * (rect.right - event.clientX)) / rect.width);
  };
  handle.onlostpointercapture = remember;
  handle.onkeydown = (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    resize(width + (event.key === "ArrowLeft" ? 2 : -2));
    remember();
  };
  function restore(layout) {
    if (!layout) return;
    if (!detailsOnly) {
      mode.select.value = layout.view || "details";
      thumbs.input.checked = layout.thumbnails !== false;
      grouped.input.checked = !!layout.grouped;
    }
    pane.input.checked =
      layout.preview ?? matchMedia("(min-width: 1050px)").matches;
    resize(layout.width ?? 28);
  }
  function layout() {
    return {
      view: mode.select.value,
      thumbnails: thumbs.input.checked,
      grouped: grouped.input.checked,
      preview: pane.input.checked,
      width,
    };
  }
  function closePreview() {
    pane.input.checked = false;
    updatePreview();
    remember();
    (expand || pane.input).focus();
  }
  function updatePreview() {
    const entry = cards.get(selected);
    const show = pane.input.checked && !!entry;
    shell.classList.toggle("project-catalog-split", show);
    handle.hidden = preview.hidden = !show;
    if (detailsOnly) {
      expand.hidden = show || !entry;
      shell.classList.toggle("items-collapsed", !expand.hidden);
    }
    preview.replaceChildren();
    preview.scrollTop = 0;
    if (!show) return;
    const header = node("div", "", "project-preview-heading"),
      close = button(detailsOnly ? "›" : "×", closePreview, {
        variant: "quiet",
        small: true,
      });
    close.setAttribute("aria-label", "Close preview");
    header.append("Preview", close);
    preview.append(header, ...entry.preview());
  }
  function choose(id, focus) {
    const next = cards.get(id);
    if (!next) return;
    if (selected !== id) {
      cards.get(selected)?.card.classList.remove("project-catalog-selected");
      selected = id;
      next.card.classList.add("project-catalog-selected");
      updatePreview();
      remember();
    }
    if (focus) (next[focus] || next.link || next.number).focus();
  }
  function register(id, { card, link, number, open, preview }) {
    cards.set(id, { card, link, number, preview });
    const interactive = "a, button, input, label, select, summary, details";
    card.onclick = (event) => {
      if (!event.target.closest(interactive)) choose(id, "link");
    };
    card.ondblclick = (event) => {
      if (!event.target.closest(interactive)) open();
    };
    for (const target of [link, number]) {
      if (!target) continue;
      target.onfocus = () => choose(id);
      target.onkeydown = (e) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const ids = [...cards.keys()];
        const i =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? ids.length - 1
              : ids.indexOf(id) + (e.key === "ArrowUp" ? -1 : 1);
        choose(ids[i], target === number ? "number" : "link");
      };
    }
  }
  function group(name, caption) {
    const fold = button(
      caption,
      () => {
        if (collapsed.has(name)) collapsed.delete(name);
        else collapsed.add(name);
        const last = list.scrollTop;
        render();
        list.scrollTop = last;
        [...list.querySelectorAll(".project-catalog-group")]
          .find((b) => b.dataset.group === name)
          ?.focus();
      },
      { variant: "quiet" },
    );
    fold.dataset.group = name;
    fold.classList.add("project-catalog-group");
    fold.setAttribute("aria-expanded", String(!collapsed.has(name)));
    return fold;
  }
  return {
    shell,
    controls,
    register,
    group,
    collapsed,
    get thumbnails() {
      return thumbs.input.checked;
    },
    get grouped() {
      return grouped.input.checked;
    },
    get tiles() {
      return mode.select.value === "tiles";
    },
    restore,
    layout,
    settings() {
      return { ...layout(), selected };
    },
    start() {
      cards.clear();
      list.dataset.view = mode.select.value;
    },
    finish() {
      if (!cards.has(selected)) selected = cards.keys().next().value;
      cards.get(selected)?.card.classList.add("project-catalog-selected");
      updatePreview();
      remember();
    },
  };
}
