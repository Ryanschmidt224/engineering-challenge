const paths = {
  plus: "M12 5v14M5 12h14",
  down: "M6 9l6 6 6-6",
  up: "M6 15l6-6 6 6",
  right: "M9 6l6 6-6 6",
  close: "M6 6l12 12M6 18 18 6",
  check: "m4 12 5 5L20 6",
  person:
    "M20 20v-1a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v1M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  calc: "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM8 7h8M8 11h.2M12 11h.2M16 11h.2M8 15h.2M12 15h.2M16 15h.2M8 18h.2M12 18h.2M16 18h.2",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  sliders:
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  note: "M4 3h16v13l-5 5H4zM15 21v-5h5M8 8h8M8 12h6",
  photo: "M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 8h.5",
  link: "M9 15l6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3",
  box: "m12 2 10 5-10 5L2 7zM2 7v10l10 5 10-5V7M12 12v10M7 5l10 5",
  edit: "M15 5l4 4M4 20l5-1L21 7l-4-4L5 15z",
  remove: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  undo: "M4 10a8 8 0 1 1 2 8M4 4v6h6",
};
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "mfg-icon");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-width", name === "more" ? "4" : "1.75");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
