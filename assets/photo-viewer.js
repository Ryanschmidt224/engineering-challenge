// Project and Workshop photos open at original resolution. The page keeps its smaller
// rendition and the gallery stays on the same media row when sizes change.
(() => {
  "use strict";
  if (window.BSPhotoViewer) return;
  let dialog = null;

  function original(src) {
    const url = new URL(src, document.baseURI);
    if (
      url.origin === location.origin &&
      (url.pathname.startsWith("/api/project-engine/projects/") ||
        url.pathname === "/api/workshop/file")
    )
      url.searchParams.delete("size");
    return url.href;
  }

  function galleryFor(img) {
    const gallery = img.closest(".project-photo-gallery")?.bsPhotoGallery?.();
    if (gallery?.length) {
      const index = gallery.findIndex(
        (entry) => entry.id === img.dataset.photoId,
      );
      if (index >= 0) return { entries: gallery, index };
    }
    const scope =
      img.closest(
        ".attachment-list, .wi-photos, .wi-editor-photos, .investigation-note-photo-gallery, .project-log-files, .project-media-grid, .photo-grid",
      ) || img.parentElement;
    const images = [
      ...scope.querySelectorAll(
        img.hasAttribute("data-workshop-photo")
          ? "img[data-workshop-photo]"
          : "img",
      ),
    ];
    return {
      entries: images.map((el) => ({ src: original(el.src), alt: el.alt })),
      index: images.indexOf(img),
    };
  }

  function control(label, text, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.textContent = text;
    button.onclick = onClick;
    return button;
  }

  function show(img) {
    close();
    const { entries, index: initial } = galleryFor(img);
    let index = initial;
    const modal = document.createElement("dialog");
    modal.className = "bs-photo-fullscreen";
    modal.setAttribute("aria-label", "Full-screen photo");
    const header = document.createElement("div");
    header.className = "bs-photo-fullscreen-header";
    const title = document.createElement("span");
    title.className = "bs-photo-fullscreen-title";
    title.setAttribute("aria-live", "polite");
    const exit = control("Close full-screen photo", "Close", close);
    const previous = control("Previous photo", "‹", () => cycle(-1));
    const next = control("Next photo", "›", () => cycle(1));
    const download = document.createElement("a");
    download.download = "";
    download.textContent = "Download";
    download.setAttribute("aria-label", "Download original");
    header.append(title);
    if (entries.length > 1) header.append(previous, next);
    header.append(download, exit);

    const stage = document.createElement("div");
    stage.className = "bs-photo-fullscreen-stage";
    const view = document.createElement("img");
    view.draggable = false;
    view.decoding = "async";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    stage.append(view, status);

    let scale = 1,
      x = 0,
      y = 0,
      drag = null;
    const fitScale = () =>
      Math.min(
        1,
        stage.clientWidth / view.naturalWidth,
        stage.clientHeight / view.naturalHeight,
      );
    const zoom = document.createElement("div");
    zoom.className = "bs-photo-fullscreen-zoom";
    const level = document.createElement("output");
    level.setAttribute("aria-label", "Zoom level");
    zoom.append(
      control("Fit", "Fit", () => reset(fitScale())),
      control("Zoom out", "−", () => adjust(0.8)),
      level,
      control("Zoom in", "+", () => adjust(1.25)),
      control("100%", "100%", () => reset(1)),
    );

    // Keep the photo centered on any axis that fits in the window.
    function render() {
      const clamp = (offset, overflow) => {
        const bound = Math.max(0, overflow / 2);
        return Math.max(-bound, Math.min(bound, offset));
      };
      x = clamp(x, view.naturalWidth * scale - stage.clientWidth);
      y = clamp(y, view.naturalHeight * scale - stage.clientHeight);
      view.style.transform =
        "translate(" + x + "px," + y + "px) scale(" + scale + ")";
      level.value = Math.round(scale * 100) + "%";
      stage.style.cursor =
        scale > fitScale() ? (drag ? "grabbing" : "grab") : "default";
    }

    function reset(value) {
      x = y = 0;
      scale = value;
      drag = null;
      render();
    }

    // Zoom around the pointer for the wheel and the center for the buttons.
    function adjust(factor, px = 0, py = 0) {
      if (view.hidden) return;
      const target = Math.max(fitScale(), Math.min(8, scale * factor));
      x = px - ((px - x) * target) / scale;
      y = py - ((py - y) * target) / scale;
      scale = target;
      render();
    }

    stage.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        const rect = stage.getBoundingClientRect();
        adjust(
          event.deltaY < 0 ? 1.2 : 1 / 1.2,
          event.clientX - rect.left - rect.width / 2,
          event.clientY - rect.top - rect.height / 2,
        );
      },
      { passive: false },
    );
    stage.onpointerdown = (event) => {
      if (event.button !== 0 || view.hidden || scale <= fitScale() || drag)
        return;
      drag = {
        id: event.pointerId,
        left: event.clientX - x,
        top: event.clientY - y,
      };
      stage.setPointerCapture(event.pointerId);
      render();
    };
    stage.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return;
      x = event.clientX - drag.left;
      y = event.clientY - drag.top;
      render();
    };
    stage.onlostpointercapture = () => {
      drag = null;
      render();
    };
    const resize = new ResizeObserver(() => {
      if (!view.hidden) reset(fitScale());
    });
    resize.observe(stage);

    function cycle(delta) {
      index = (index + delta + entries.length) % entries.length;
      const entry = entries[index];
      const src = original(entry.src);
      title.textContent =
        (entry.alt || "Photo") +
        (entries.length > 1
          ? " · " + (index + 1) + " / " + entries.length
          : "");
      download.href = src;
      view.alt = entry.alt || "Photo";
      view.hidden = true;
      zoom.inert = true;
      level.value = "…";
      status.textContent = "Loading original…";
      // Keep the selected preview on screen while the original arrives.
      stage.style.backgroundImage =
        index === initial && img.complete && img.naturalWidth
          ? "url(" + JSON.stringify(img.currentSrc || img.src) + ")"
          : "";
      view.onload = () => {
        stage.style.backgroundImage = "";
        status.textContent = "";
        view.hidden = false;
        zoom.inert = false;
        reset(fitScale());
      };
      view.onerror = () => {
        status.textContent = "Could not load the original photo.";
      };
      view.src = src;
    }
    modal.onkeydown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (entries.length > 1) cycle(event.key === "ArrowLeft" ? -1 : 1);
      } else if (event.key === "+" || event.key === "=") adjust(1.25);
      else if (event.key === "-") adjust(0.8);
      else return;
      event.preventDefault();
    };
    modal.onclose = () => {
      if (dialog === modal) dialog = null;
      resize.disconnect();
      modal.remove();
    };
    modal.append(header, stage, zoom);
    document.body.append(modal);
    dialog = modal;
    modal.showModal();
    cycle(0);
    exit.focus();
  }

  function close() {
    dialog?.close();
  }

  function openPhoto(event) {
    const img = event.target;
    if (
      !(img instanceof HTMLImageElement) ||
      !img.isConnected ||
      (document.body.classList.contains("workshop-app") &&
        !img.hasAttribute("data-workshop-photo")) ||
      img.closest(
        "a, button, nav, .top, .bs-photo-fullscreen, .bs-markup-toolbar, .bs-photo-actions",
      )
    )
      return;
    if (!img.src || /\.svg(?:[?#]|$)/i.test(img.src)) return;
    if (
      !img.hasAttribute("data-workshop-photo") &&
      !img.src.includes("?inline=1") &&
      img.naturalWidth < 48 &&
      img.naturalHeight < 48
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    show(img);
  }
  document.addEventListener("dblclick", openPhoto, true);
  document.addEventListener(
    "click",
    (event) => {
      if (event.pointerType === "touch") openPhoto(event);
    },
    true,
  );
  window.BSPhotoViewer = Object.freeze({ open: show, close });
})();
