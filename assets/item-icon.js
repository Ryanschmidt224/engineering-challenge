const paths = {
  part: "M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  tool: "M14.1 6.5a5 5 0 0 1 6.3-4.1L17 5.7 18.3 7l3.3-3.4a5 5 0 0 1-6.4 6.2L5 20l-3-3L12.2 6.8 14.1 6.5Z",
  document: "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6M9 16h4",
  code: "M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18",
  assembly: "M8 2h8v6H8zM2 16h7v6H2zM15 16h7v6h-7zM12 8v4m-7 4v-4h14v4",
  add: "M5 12h14M12 5v14",
};
export function itemIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    p = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  p.setAttribute("d", paths[kind] || paths.part);
  svg.append(p);
  return svg;
}
