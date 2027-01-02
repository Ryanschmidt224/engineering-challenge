const paths = {
  shipping:
    "M2 17V5h13v12H9m-4 0H2m13-9h4l3 5v4h-2m-4 0h-1M9 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm11 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  resources: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  pin: "m14 3 7 7-2 2-2-1-4 5v3l-8-8h3l5-4-1-2zM9 15l-6 6",
  search: "M17 17l5 5M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z",
  part: "M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  tool: "M14.1 6.5a5 5 0 0 1 6.3-4.1L17 5.7 18.3 7l3.3-3.4a5 5 0 0 1-6.4 6.2L5 20l-3-3L12.2 6.8 14.1 6.5Z",
  development:
    "M9 3h6m-5 0v7L4 20a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1l-6-10V3M8 14h8",
  document: "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6M9 16h4",
  code: "M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18",
  assembly: "M8 2h8v6H8zM2 16h7v6H2zM15 16h7v6h-7zM12 8v4m-7 4v-4h14v4",
  person:
    "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  settings:
    "M4 5h4m4 0h8M4 12h10m4 0h2M4 19h4m4 0h8M12 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM12 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  folder: "M2 19V5h8l2 3h10v11z M2 10h20",
  tasks: "M5 3h14v18H5zM8 8l1.5 1.5 3-3M15 8h1M8 15l1.5 1.5 3-3M15 15h1",
  book: "M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2ZM12 6v15",
  orders: "M4 3h16v18l-4-2-4 2-4-2-4 2zM8 8h8M8 12h8M8 16h4",
  inventory: "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  manufacturing: "M3 21V4h4l1 9 6-5v5l7-5v13zM8 17h1m3 0h1m3 0h1",
  add: "M5 12h14M12 5v14",
};
export function itemIcon(kind, path) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    p = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  p.setAttribute("d", path || paths[kind] || paths.part);
  svg.append(p);
  return svg;
}
