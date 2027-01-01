import { initKnowledgeDirectory } from "./knowledge-directory.js";
import { referenceHash } from "./calculator-catalog.js";
import { initDirectory } from "./project-directory.js";
import { createDirectoryFilters } from "./directory-filters.js";
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
export function initCalculatorDirectory({ root, calculators }) {
  if (!root) return;
  root.className = "";
  const referenceOnly =
    new URLSearchParams(location.search).get("view") === "reference";
  if (referenceOnly) {
    document.title = "Reference — Building Schmidt";
  }
  const items = calculators.map((item) => ({
    ...item,
    shortSummary: item.subtitle,
    description: item.detail,
  }));
  const directory = element("div", "calculator-directory"),
    toolbar = element("div", "ui-directory-toolbar");
  const categoryBar = element("div", "calculator-categories");
  categoryBar.setAttribute("role", "group");
  categoryBar.setAttribute("aria-label", "Calculator categories");
  // Use catalog order and leave out categories with no tools.
  const categories = new Set(["All", ...items.map((item) => item.category)]);
  let category = "All";
  for (const name of categories) {
    const button = element("button", "ui-button", name);
    button.type = "button";
    button.setAttribute("aria-pressed", String(name === category));
    button.onclick = () => {
      category = name;
      for (const item of categoryBar.children)
        item.setAttribute("aria-pressed", String(item === button));
      render();
    };
    categoryBar.append(button);
  }
  const searchLabel = element("label", "ui-toolbar-search"),
    search = element("input", "ui-control");
  search.type = "search";
  search.placeholder = "Search calculators and references…";
  search.setAttribute("aria-label", "Search calculators and references");
  searchLabel.append(search);
  const sortLabel = element("label", "ui-toolbar-field", "Sort by"),
    sort = element("select", "ui-control");
  sort.setAttribute("aria-label", "Calculator sort order");
  for (const [value, label] of [
    ["name_asc", "Name A–Z"],
    ["name_desc", "Name Z–A"],
  ]) {
    const option = element("option", "", label);
    option.value = value;
    sort.append(option);
  }
  sortLabel.append(sort);
  const status = element("span", "muted ui-toolbar-count");
  status.setAttribute("role", "status");
  let render = () => {};
  const filters = createDirectoryFilters({
    items: () => items,
    onChange: () => render(),
  });
  toolbar.append(searchLabel, filters.menu, sortLabel, status);
  const grid = element("div", "ui-project-list"),
    empty = element("p", "muted");
  empty.hidden = true;
  directory.append(categoryBar, toolbar, filters.selected, grid, empty);
  const detail = element("div", "calculator-detail");
  detail.hidden = true;
  const forms = new Map();
  let active = null;
  const isReference = () =>
    location.hash === referenceHash ||
    location.hash.startsWith(referenceHash + "/");
  const close = (button) => {
    if (isReference() || location.hash === "#" + active)
      history.replaceState(null, "", location.pathname + location.search);
    active = null;
    detail.hidden = true;
    directory.hidden = false;
    document.documentElement.classList.remove("calculator-reference-print");
    (button?.isConnected
      ? button
      : directory.querySelector("input[type=search]")
    ).focus();
  };
  const open = async (item, button) => {
    if (item.id === "bolts-threads" && !isReference())
      history.pushState(null, "", referenceHash);
    const cached = forms.get(item.id);
    const panel =
      cached ||
      window.BSUI.section({
        title: item.name,
        role: "calculator-" + item.id,
        open: true,
      });
    active = item.id;
    const back = window.BSUI.button(
      referenceOnly ? "Back to Reference" : "Back to Calculators",
      () => close(button),
    );
    detail.replaceChildren(back, panel.root);
    detail.hidden = false;
    directory.hidden = true;
    panel.root.open = true;
    document.documentElement.classList.toggle(
      "calculator-reference-print",
      active === "bolts-threads",
    );
    panel.header.focus();
    if (!cached) {
      const message = element("p", "muted", "Loading…");
      message.setAttribute("role", "status");
      panel.body.append(message);
      try {
        const renderTool = await calculatorRenderer(item.id);
        // Back and hash navigation stay responsive during the download.
        if (detail.hidden || !detail.contains(panel.root)) return;
        const host = element("div", "");
        panel.route = renderTool(host, item, element);
        panel.body.replaceChildren(host);
        forms.set(item.id, panel);
      } catch (error) {
        console.error("Unable to open " + item.name, error);
        message.textContent =
          "Could not open " + item.name + ". Check your connection and reload.";
        // Browsers may cache rejected module imports until the next page load.
        panel.body.append(
          window.BSUI.button("Reload page", () => location.reload()),
        );
        return;
      }
    }
    panel.route?.();
  };
  if (referenceOnly) initKnowledgeDirectory(directory, { referenceOnly: true });
  else {
    ({ render } = initDirectory({
      grid,
      toolbar,
      projects: () =>
        category === "All"
          ? items
          : items.filter((item) => item.category === category),
      tags: () => filters.active,
      search,
      sort,
      status,
      empty,
      noun: "entries",
      viewLabel: "Calculator view",
      storageKey: "bs-calculator-view",
      initialView: window.matchMedia("(min-width: 1025px)").matches
        ? "list"
        : "details",
      coverUrl: (item) => "assets/calculator-drawings/" + item.id + ".svg",
      onOpen: open,
    }));
    filters.render();
    render();
  }
  root.replaceChildren(directory, detail);
  function openToolFromUrl() {
    const id = isReference() ? "bolts-threads" : location.hash.slice(1);
    const requested = items.find((item) => item.id === id);
    if (requested && active !== id) void open(requested);
    else if (!requested && active) close();
  }
  window.addEventListener("hashchange", openToolFromUrl);
  openToolFromUrl();
}

async function calculatorRenderer(id) {
  switch (id) {
    case "screw-clamp":
    case "dowel-fit":
      return (await import("./fastener-force-ui.js")).renderFastener;
    case "units":
    case "time":
      return (await import("./calculator-shop.js")).renderShopCalculator;
    case "bolts-threads":
      return (await import("./bolts-threads.js")).renderBoltsThreads;
    case "material-properties":
      return (await import("./material-properties.js"))
        .renderMaterialProperties;
    case "sheet-metal":
      return (await import("./sheet-metal-reference.js")).renderSheetMetal;
    case "dc-wire-power":
      return (await import("./dc-wire-power-ui.js")).renderDCWirePower;
    case "wire-resistance":
      return (await import("./wire-resistance-ui.js")).renderWireCalculator;
    default:
      return (await import("./basic-calculators.js")).renderBasicCalculator;
  }
}
